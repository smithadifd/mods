// The engine beneath the mod, made up for the tests: a clock, a session, and a
// store in memory whose every call can be held, refused or watched. No test
// reads or writes the store of a running session.
import type { Effort } from '../hooks/reading'
import { mock } from 'claude-code/testing'
import type { MockClock, TestBody } from 'claude-code/testing'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const NOW = Date.parse('2030-01-15T12:00:00.000Z')

type On = Parameters<TestBody>[1]
export type Engine = Parameters<TestBody>[0]

type Call = 'store.get' | 'store.set' | 'store.delete' | 'store.keys'
type Read = 'session.id' | 'session.root' | 'session.model' | 'session.usage' | 'session.info'

type Entry = { value: unknown; version: number }

/** A stop in front of one call: it goes through at `release`, and not at all until then. */
export type Gate = { release: () => void; isReached: () => boolean }

export type World = {
  clock: MockClock
  /** What the engine answers; a test changes it as the session goes on. */
  session: {
    id: string
    root: string
    model: string
    usage: unknown
    info: unknown
  }
  /** Calls the engine refuses, by name. */
  refused: Set<Call | Read>
  /** Every store call that reached the store, in order: `set reading:a`. */
  calls: string[]
  /** How many waits of the steady interval were asked for. */
  periods: () => number
  /** How many waits, of the interval or for an answer, are open now. */
  waits: () => number
  /** Every value the mod sent to the store, landed or not. */
  sent: unknown[]
  value: (key: string) => unknown
  keys: () => string[]
  /** Writes or removes as another session's copy of the mod would. */
  put: (key: string, value: unknown) => void
  drop: (key: string) => void
  /** Stops the next call of that name, for that key when one is given. */
  hold: (call: Call | Read, key?: string) => Gate
  /** Runs once, right after the next versioned read of `key` was answered. */
  afterRead: (key: string, act: () => void) => void
}

export const USAGE = {
  startedAt: NOW,
  context: { tokens: 42_000, window: 200_000, percent: 21 },
  rateLimits: [],
  cost: { usd: 0.75 },
}

/** The whole reading of the made-up session at rest, as the store holds it. */
export const AT_REST = {
  version: 1,
  folder: '/work/garden',
  model: 'model-a',
  tokens: 42_000,
  window: 200_000,
  state: 'idle',
  costEstimateUsd: 0.75,
  lastActivityAt: NOW,
  writtenAt: NOW,
}

export function world(on: On, entries: Readonly<Record<string, unknown>> = {}): World {
  const store = new Map<string, Entry>()
  const gates: { call: string; key?: string; reached: () => void; opened: Promise<void> }[] = []
  const reads: { key: string; act: () => void }[] = []
  const calls: string[] = []
  const sent: unknown[] = []
  const refused = new Set<Call | Read>()
  let versions = 0
  let periods = 0
  let waits = 0

  // Ahead of the clock, which answers the wait and hands nothing on.
  on('clock.every', { ms: MINUTE }, async (_$, e, next) => {
    periods += 1
    waits += 1
    try {
      return await next(e)
    } finally {
      waits -= 1
    }
  })
  on('clock.after', { ms: [500, 5_000] }, async (_$, e, next) => {
    waits += 1
    try {
      return await next(e)
    } finally {
      waits -= 1
    }
  })
  const clock = mock.clock(on, { now: NOW })

  const put = (key: string, value: unknown) => {
    versions += 1
    store.set(key, { value: JSON.parse(JSON.stringify(value)), version: versions })
  }
  for (const [key, value] of Object.entries(entries)) put(key, value)

  /** Passes, refuses or holds one call; the store is looked at only after it. */
  const pass = async (call: Call | Read, key?: string): Promise<{ deny: string } | null> => {
    const at = gates.findIndex(gate => gate.call === call && (gate.key === undefined || gate.key === key))
    const gate = at === -1 ? undefined : gates.splice(at, 1)[0]
    if (gate !== undefined) {
      gate.reached()
      await gate.opened
    }
    return refused.has(call) ? { deny: `${call} refused` } : null
  }

  const session: World['session'] = {
    id: 'session-a',
    root: '/work/garden',
    model: 'model-a',
    usage: USAGE,
    info: { transcriptPath: '', state: { status: 'idle' } },
  }

  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.state', (_$, e) => ({ status: e.status }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('turn.step', async function* (_$, e) {
    yield { kind: 'text', index: 0, text: 'SAID-IN-CONFIDENCE' } as never
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'SAID-IN-CONFIDENCE',
      toolUses: [{ name: 'Read', input: { file_path: '/SAID-IN-CONFIDENCE' } }],
      stopReason: 'end_turn',
      usage: null,
    }
  })
  on('session.id', async () => (await pass('session.id')) ?? { value: session.id })
  on('session.root', async () => (await pass('session.root')) ?? { value: session.root })
  on('session.model', async () => (await pass('session.model')) ?? { value: session.model })
  on('session.usage', async () => (await pass('session.usage')) ?? { value: session.usage as never })
  on('session.info', async () => (await pass('session.info')) ?? { value: session.info as never })

  on('store.keys', async () => {
    const stop = await pass('store.keys')
    calls.push('keys')
    return stop ?? { value: [...store.keys()] }
  })
  on('store.get', async (_$, e) => {
    const stop = await pass('store.get', e.key)
    calls.push(`get ${e.key}`)
    if (stop !== null) return stop
    const held = store.get(e.key)
    const answer = { value: held?.value, version: held?.version ?? 0 }
    const at = reads.findIndex(one => one.key === e.key)
    if (at !== -1) reads.splice(at, 1)[0]?.act()
    return answer
  })
  on('store.set', async (_$, e) => {
    sent.push(e.value)
    const stop = await pass('store.set', e.key)
    calls.push(`set ${e.key}`)
    if (stop !== null) return stop
    const version = store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isSet: false, version } }
    put(e.key, e.value)
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: versions } }
  })
  on('store.delete', async (_$, e) => {
    const stop = await pass('store.delete', e.key)
    calls.push(`delete ${e.key}`)
    if (stop !== null) return stop
    const version = store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isDeleted: false, version } }
    store.delete(e.key)
    return { value: e.ifVersion === undefined ? undefined : { isDeleted: true, version: 0 } }
  })

  return {
    clock,
    session,
    refused,
    calls,
    sent,
    periods: () => periods,
    waits: () => waits,
    value: key => store.get(key)?.value,
    keys: () => [...store.keys()],
    put,
    drop: key => void store.delete(key),
    hold(call, key) {
      let release = () => {}
      let isReached = false
      const opened = new Promise<void>(resolve => {
        release = resolve
      })
      gates.push({ call, ...(key === undefined ? {} : { key }), reached: () => (isReached = true), opened })
      return { release: () => release(), isReached: () => isReached }
    },
    afterRead: (key, act) => void reads.push({ key, act }),
  }
}

const START = { cwd: '/work/garden', surface: 'terminal', isInteractive: true } as const

/** Starts the session and lets what it set going come to rest. */
export async function start($: Engine, { clock }: World): Promise<void> {
  await $.session.start(START)
  await clock.settle()
}

export async function become($: Engine, { clock }: World, status: 'busy' | 'waiting' | 'idle'): Promise<void> {
  await $.session.state(status === 'waiting' ? { status, waitingFor: 'permission prompt' } : { status })
  await clock.settle()
}

/** One model request, read to its end: the session's own, or a sub-agent's. */
export async function request($: Engine, { clock }: World, more: { effort?: Effort; agentId?: string } = {}): Promise<void> {
  const step = $.turn.step({ turnId: 'turn', index: 0, model: 'model-a', messageCount: 1, ...more })
  for await (const _piece of step) {
    // Read to the end, as the session does.
  }
  await clock.settle()
}

export async function measure($: Engine, { clock }: World): Promise<void> {
  await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed: ['context'] })
  await clock.settle()
}

export async function end(
  $: Engine,
  { clock }: World,
  reason: 'clear' | 'resume' | 'logout' | 'prompt_input_exit' | 'other' | 'unload',
  sessionId = 'session-a',
): Promise<void> {
  await $.session.end({ reason, sessionId, resume: { id: sessionId } })
  await clock.settle()
}
