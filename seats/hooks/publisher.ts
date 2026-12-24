// Keeps this session's reading in the mod's store: what is written, when, and
// how it is removed. No call here is awaited by a turn, and every call is given
// up after a while, so a store that does not answer holds up nothing.
import type { EngineInterface, SessionState, Timer } from 'claude-code'

import { INTERVAL_MS, KEY_PREFIX, isPastAge, keyOf, parseReading, toStored } from './reading'

/** How long a call may take before it is given up. */
const CALL_MS = 5_000

/** The most a session's end waits for its reading to go: every mod's end shares about 1.5 seconds. */
const END_MS = 500

type Request = { effort: unknown; model: string | undefined }

/** What one load of the mod remembers of the session it runs in. */
export type Publisher = {
  timer: Timer | null
  state: SessionState['status'] | null
  /** The session's own last request; a sub-agent's is not kept. */
  lastRequest: Request | null
  /** Null until this load of the mod has heard activity or read it from the store. */
  activityAt: number | null
  /** The figures of the last write that landed; a change is told from these. */
  landed: string | null
  /**
   * The session that just ended while the process goes on under another. Until
   * the swap is through, Claude Code may still answer the ended one's id.
   */
  ended: { sessionId: string; ticks: number } | null
  isClosed: boolean
  /** Raised at every end: a write begun before it must not land after it. */
  epoch: number
  inFlight: Promise<void>
  isRunning: boolean
  isDue: boolean
  isIntervalDue: boolean
}

export function createPublisher(): Publisher {
  return {
    timer: null,
    state: null,
    lastRequest: null,
    activityAt: null,
    landed: null,
    ended: null,
    isClosed: false,
    epoch: 0,
    inFlight: Promise.resolve(),
    isRunning: false,
    isDue: false,
    isIntervalDue: false,
  }
}

/** `call`'s answer, or a rejection once `ms` have passed without one. */
function within<T>($: EngineInterface, ms: number, call: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = $.clock.after(ms, () => reject(new Error(`no answer in ${ms} ms`)))
    call.then(
      answer => {
        timer.cancel()
        resolve(answer)
      },
      error => {
        timer.cancel()
        reject(error)
      },
    )
  })
}

/** `call`'s answer, or undefined when it fails or does not come. */
function maybe<T>($: EngineInterface, call: Promise<T>): Promise<T | undefined> {
  return within($, CALL_MS, call).catch(() => undefined)
}

/** Removes other sessions' readings past the stated age, each only at the version its age was read from. */
async function sweep($: EngineInterface): Promise<void> {
  const own = keyOf(await within($, CALL_MS, $.session.id()))
  for (const key of await within($, CALL_MS, $.store.keys())) {
    if (key === own || !key.startsWith(KEY_PREFIX)) continue
    try {
      const held = await within($, CALL_MS, $.store.get(key, { isVersioned: true }))
      if (!isPastAge(held.value, await $.clock.now())) continue
      await within($, CALL_MS, $.store.delete(key, { ifVersion: held.version }))
    } catch {
      // This one stays until the next session starts; the others still go.
    }
  }
}

async function noteActivity($: EngineInterface, own: Publisher): Promise<void> {
  own.activityAt = await $.clock.now()
}

async function write($: EngineInterface, own: Publisher, isInterval: boolean): Promise<void> {
  const { epoch } = own
  const [sessionId, folder, model, usage] = await Promise.all([
    maybe($, $.session.id()),
    maybe($, $.session.root()),
    maybe($, $.session.model()),
    maybe($, $.session.usage()),
  ])
  const key = keyOf(sessionId)
  if (key === null) return
  if (own.ended !== null) {
    // Two intervals on, the same id is the session resumed, not the end still under way.
    if (own.ended.sessionId === sessionId && own.ended.ticks < 2) return
    own.ended = null
  }

  const figures = {
    folder,
    model,
    effort: own.lastRequest !== null && own.lastRequest.model === model ? own.lastRequest.effort : undefined,
    tokens: usage?.context.tokens,
    window: usage?.context.window,
    state: own.state ?? undefined,
    costEstimateUsd: usage?.cost?.usd,
  }
  const mark = JSON.stringify([key, figures])
  if (!isInterval && mark === own.landed) return

  // Read at every write: the entry may have been removed or written since the last.
  const held = await within($, CALL_MS, $.store.get(key, { isVersioned: true }))
  const now = await $.clock.now()
  if (own.epoch !== epoch) return
  own.activityAt ??= parseReading(key, held.value)?.lastActivityAt ?? now
  const stored = toStored({ ...figures, lastActivityAt: Math.min(own.activityAt, now), writtenAt: now })
  if (stored === null) return

  // Written only over the version just read, so of two writes the older one,
  // however late it comes through, finds its version gone and is dropped.
  const sending = $.store.set(key, stored, { ifVersion: held.version })
  own.inFlight = sending
    .then(async sent => {
      // It came through after the session's end had removed the entry: remove it again.
      if (sent.isSet && own.epoch !== epoch) await $.store.delete(key, { ifVersion: sent.version })
    })
    .catch(() => {})
  const sent = await within($, CALL_MS, sending)
  if (sent.isSet && own.epoch === epoch) own.landed = mark
}

/** One write at a time; what is asked for meanwhile is one more write after it, with the figures of then. */
async function run($: EngineInterface, own: Publisher): Promise<void> {
  own.isRunning = true
  while (own.isDue && !own.isClosed) {
    const isInterval = own.isIntervalDue
    own.isDue = false
    own.isIntervalDue = false
    try {
      await write($, own, isInterval)
    } catch {
      // Skipped: the next interval writes again.
    }
  }
  own.isRunning = false
}

function ask($: EngineInterface, own: Publisher, isInterval: boolean): void {
  own.isDue = true
  own.isIntervalDue ||= isInterval
  if (!own.isRunning) void run($, own)
}

/** The session is up, or the mod was loaded again in one that is. */
export function start($: EngineInterface, own: Publisher): void {
  own.isClosed = false
  own.timer?.cancel()
  own.timer = $.clock.every(INTERVAL_MS, () => {
    if (own.ended !== null) own.ended.ticks += 1
    ask($, own, true)
  })
  void maybe($, $.session.info()).then(info => {
    own.state ??= info?.state?.status ?? null
    ask($, own, true)
  })
  void sweep($).catch(() => {})
}

/** What the session is doing changed. */
export function hearState($: EngineInterface, own: Publisher, status: SessionState['status']): void {
  // The first state heard after a load is where the session stands, not a move.
  const isMove = own.state !== null && own.state !== status
  own.state = status
  if (isMove) void noteActivity($, own).then(() => ask($, own, false), () => ask($, own, false))
  else ask($, own, false)
}

/** The session's figures moved. */
export function hearFigures($: EngineInterface, own: Publisher): void {
  ask($, own, false)
}

/** A model request is about to go out: `sent` is the session's own, null a sub-agent's. */
export function hearRequest($: EngineInterface, own: Publisher, sent: { effort: unknown } | null): void {
  void noteActivity($, own).catch(() => {})
  if (sent === null) return
  const { epoch } = own
  void maybe($, $.session.model()).then(model => {
    if (own.epoch !== epoch) return
    const last = own.lastRequest
    own.lastRequest = { effort: sent.effort, model }
    // The session bound now sends requests: whatever its id, it is not the one that ended.
    own.ended = null
    if (last === null || last.effort !== sent.effort || last.model !== model) ask($, own, false)
  })
}

/** A response is in. */
export function hearResponse($: EngineInterface, own: Publisher): void {
  void noteActivity($, own).catch(() => {})
}

/**
 * The session ended, and with `isFollowed` another one takes its place in this
 * process. Resolves once its reading is gone, or after a short wait.
 */
export async function end($: EngineInterface, own: Publisher, sessionId: string, isFollowed: boolean): Promise<void> {
  own.epoch += 1
  own.landed = null
  own.lastRequest = null
  own.activityAt = null
  if (isFollowed) {
    own.ended = { sessionId, ticks: 0 }
  } else {
    own.isClosed = true
    own.timer?.cancel()
    own.timer = null
  }
  const key = keyOf(sessionId)
  if (key === null) return
  await within($, END_MS, Promise.all([$.store.delete(key), own.inFlight])).catch(() => {})
}

async function remove($: EngineInterface, own: { key: string | null }): Promise<boolean> {
  try {
    own.key ??= keyOf(await within($, CALL_MS, $.session.id()))
    if (own.key !== null) await within($, CALL_MS, $.store.delete(own.key))
    return true
  } catch {
    return false
  }
}

/** With publishing off: removes this session's reading, and asks again each interval until it is gone. */
export async function withdraw($: EngineInterface): Promise<void> {
  // The id asked for once: a session that follows in this process has written nothing.
  const own = { key: null }
  if (await remove($, own)) return
  const timer = $.clock.every(INTERVAL_MS, () => {
    void remove($, own).then(isGone => {
      if (isGone) timer.cancel()
    })
  })
}
