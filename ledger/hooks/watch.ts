// Keeps the band's count: one session on a ledger reads its open asks, and the others draw from what it shares.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Timer } from 'claude-code'

import type { AskReading, BandAsks } from '../types'
import { ASK_MS, LOOK_MS, canShare, entryOf, isAbsolute, keyFor, lookIn, parseShared, take, toastText, waitFor } from './asks'
import type { Shared } from './asks'
import { ASK_LIMIT, isMissingDatabase, listData, parseAsks, parseDoctor, sourceOf } from './cli'
import type { Cli } from './cli'
import { exec } from './exec'

/** How long a read of the ledger may take: less than a claim, so a session that is only slow keeps its turn. */
const READ_MS = 45_000
/** How long a store call is waited for. The store is locked by whoever writes it, and may never answer. */
const STORE_MS = 5_000

const band = atom({ plugin: 'ledger', key: 'asks' } as const, null, { shape: 'asks-1' })
// The claim this session has in the store, kept so that a reload of this module can still give it back.
const claimed = atom({ plugin: 'ledger', key: 'claim' } as const, null)

/** What `call` answers, or a rejection once `ms` have passed on the engine's clock. */
async function within<T>($: EngineInterface, ms: number, call: Promise<T>): Promise<T> {
  const done = new AbortController()
  const late = $.clock.sleep(ms, { signal: done.signal }).then((): never => {
    throw new Error('no answer in time')
  })
  try {
    return await Promise.race([call, late])
  } finally {
    done.abort()
  }
}

/**
 * Whether what the session holds is of the ledger it is on now. The key decides when both are known: another folder can
 * lead to the same ledger, and the same words to another one.
 */
function isSame(held: BandAsks, ctx: string, key: string | null): boolean {
  return held.key !== null && key !== null ? held.key === key : held.ctx === ctx
}

/** What one load of the module keeps of its readings; what must outlast a reload is in the state. */
export type Watch = {
  readonly cli: Cli
  readonly isOn: boolean
  busySince: number | null
  nextLook: Timer | null
  known: { ctx: string; key: string } | null
  /** After a failed read this session lets the others go first, once. */
  retryAt: number
}

export function watchOf(cli: Cli, isOn: boolean): Watch {
  return { cli, isOn, busySince: null, nextLook: null, known: null, retryAt: 0 }
}

/**
 * What decides which ledger the command reads: the options, `LEDGER_DB` without a database option, and the session's
 * folder unless the database is named by an absolute path.
 */
async function contextOf($: EngineInterface, watch: Watch): Promise<string> {
  const given = watch.cli.db !== '' ? watch.cli.db : ((await $.env.get('LEDGER_DB').catch(() => undefined)) ?? '')
  const folder = isAbsolute(given) ? '' : await $.session.cwd().catch(() => '?')
  return JSON.stringify([sourceOf(watch.cli), given, folder])
}

/** The store key of the ledger, from the path `doctor` reports; null when it reports none. Throws when there is no database. */
async function keyOf($: EngineInterface, watch: Watch, ctx: string): Promise<string | null> {
  if (watch.known?.ctx === ctx) return watch.known.key
  let path: string
  try {
    path = parseDoctor(listData('doctor', await within($, READ_MS, exec($, watch.cli, 'doctor', [])))).path
  } catch (error) {
    if (isMissingDatabase(error)) throw error
    return null
  }
  if (!isAbsolute(path)) return null
  const key = await keyFor(path)
  // The folder or the variable may have changed while `doctor` ran: then nobody knows what the path belongs to.
  if ((await contextOf($, watch)) !== ctx) return null
  watch.known = { ctx, key }
  return key
}

async function readAsks($: EngineInterface, watch: Watch, now: number): Promise<AskReading> {
  const { rows, isCut } = parseAsks(listData('questions', await within($, READ_MS, exec($, watch.cli, 'questions', ['--limit', String(ASK_LIMIT)]))))
  const marks = rows.map(one => {
    const at = Date.parse(one.askedAt)
    return { id: one.eventId, at: at >= 0 ? at : null }
  })
  return { readAt: now, asks: marks, isCut }
}

/** Takes a reading over into the session, with one toast for the asks that are new to it. */
async function adopt($: EngineInterface, ctx: string, reading: AskReading | null): Promise<void> {
  if (reading === null) return
  const now = await $.clock.now()
  let fresh = 0
  await update($, band, held => {
    fresh = 0
    // The session has gone over to another ledger meanwhile.
    if (held === null || held.ctx !== ctx) return held
    const taken = take(held, reading, now)
    fresh = taken.fresh
    return taken.held
  })
  if (fresh > 0) $.ui.toast(toastText(fresh))
}

/** Reads for this session alone: the store does not answer, or cannot be keyed because nobody knows which ledger this is. */
async function readAlone($: EngineInterface, watch: Watch, ctx: string): Promise<null> {
  const reading = await readAsks($, watch, await $.clock.now())
  if ((await contextOf($, watch)) === ctx) await adopt($, ctx, reading)
  return null
}

function getShared($: EngineInterface, key: string): Promise<{ value: unknown; version: number }> {
  return within($, STORE_MS, $.store.get(key, { isVersioned: true }))
}

function setShared($: EngineInterface, key: string, shared: Shared, ifVersion: number): Promise<{ isSet: boolean }> {
  return within($, STORE_MS, $.store.set(key, entryOf(shared), { ifVersion }))
}

/** One turn: draws from the shared reading, or takes the claim and reads. Answers when to look again before the next interval. */
async function turn($: EngineInterface, watch: Watch, startedAt: number): Promise<number | null> {
  const ctx = await contextOf($, watch)
  let key: string | null = null
  let isGone = false
  try {
    key = await keyOf($, watch, ctx)
  } catch {
    isGone = true
  }
  await update($, band, (held): BandAsks =>
    held !== null && isSame(held, ctx, key) ? { ...held, ctx, key: key ?? held.key, beat: startedAt } : { ctx, key, startedAt, beat: startedAt, reading: null, seen: null, isHidden: false },
  )
  if (isGone) return null
  if (key === null) return readAlone($, watch, ctx)

  let got: { value: unknown; version: number }
  try {
    got = await getShared($, key)
  } catch {
    return readAlone($, watch, ctx)
  }
  const now = await $.clock.now()
  const shared = parseShared(got.value, now)
  if (waitFor(shared, now) > 0) {
    await adopt($, ctx, shared.reading)
    return lookIn(shared, now)
  }
  if (now < watch.retryAt) return watch.retryAt - now

  const by = crypto.randomUUID()
  try {
    await update($, claimed, () => ({ key, by }))
    const took = await setShared($, key, { reading: shared.reading, claim: { by, until: now + ASK_MS } }, got.version)
    if (!took.isSet) return LOOK_MS
  } catch {
    return readAlone($, watch, ctx)
  }

  let reading: AskReading
  try {
    reading = await readAsks($, watch, now)
  } catch {
    // The claim stands until its end: the ledger is asked once an interval, not once by every session in turn.
    watch.retryAt = now + ASK_MS + LOOK_MS
    await adopt($, ctx, shared.reading)
    return null
  }
  if ((await contextOf($, watch)) !== ctx) {
    await release($)
    return LOOK_MS
  }
  await adopt($, ctx, reading)
  if (canShare(reading)) await share($, ctx, key, by, reading)
  else await release($)
  return null
}

/** Writes a reading to the store and ends the claim, unless the claim was lost while reading: then the store has a newer word. */
async function share($: EngineInterface, ctx: string, key: string, by: string, reading: AskReading): Promise<void> {
  try {
    const got = await getShared($, key)
    const current = parseShared(got.value, await $.clock.now())
    if (current.claim?.by !== by) return await adopt($, ctx, current.reading)
    await setShared($, key, { reading, claim: null }, got.version)
    await update($, claimed, () => null)
  } catch {
    // Nothing is lost: the session has its reading, and the claim ends by itself.
  }
}

async function tick($: EngineInterface, watch: Watch): Promise<void> {
  const now = await $.clock.now()
  // Every wait in a turn is bounded, but should one hang all the same, a later turn does not wait for it.
  if (watch.busySince !== null && now - watch.busySince < 2 * ASK_MS) return
  watch.busySince = now
  let look: number | null = null
  try {
    look = await turn($, watch, now)
  } catch {
    // A refused read: what is on screen stands with its age.
  } finally {
    if (watch.busySince === now) watch.busySince = null
  }
  // One look ahead at a time: a session that keeps waiting for others must not gather timers.
  watch.nextLook?.cancel()
  watch.nextLook = look === null ? null : $.clock.after(look, () => void tick($, watch).catch(() => undefined))
}

async function release($: EngineInterface): Promise<void> {
  const mine = await read($, claimed)
  if (mine === null) return
  const got = await getShared($, mine.key)
  const { reading, claim } = parseShared(got.value, await $.clock.now())
  if (claim?.by === mine.by) {
    if (reading === null) await within($, STORE_MS, $.store.delete(mine.key, { ifVersion: got.version }))
    else await setShared($, mine.key, { reading, claim: null }, got.version)
  }
  await update($, claimed, held => (held?.by === mine.by ? null : held))
}

/** Begins the readings, or, with the band off, only takes back what this session left behind. Never awaited by a hook. */
export async function startAsks($: EngineInterface, watch: Watch): Promise<void> {
  if (watch.isOn) $.clock.every(ASK_MS, () => void tick($, watch).catch(() => undefined))
  // What this session claimed before a reload is of no use to the module that runs now.
  await release($).catch(() => undefined)
  if (watch.isOn) await tick($, watch).catch(() => undefined)
  else if ((await read($, band)) !== null) await update($, band, () => null)
}

/** Gives up this session's claim, so that another session need not wait for its end. */
export async function releaseAsks($: EngineInterface): Promise<void> {
  await release($).catch(() => undefined)
}

/** The asks to draw: none before a good reading, when hidden, or when they are of another ledger than the session's. */
export async function shownAsks($: EngineInterface, watch: Watch): Promise<{ reading: AskReading; hide: () => Promise<unknown> } | null> {
  if (!watch.isOn) return null
  const held = await read($, band)
  if (held === null || held.reading === null || held.isHidden || held.ctx !== (await contextOf($, watch))) return null
  const { seen } = held
  // An ask that arrived after this was drawn is not the one the person put away.
  return { reading: held.reading, hide: () => update($, band, now => (now !== null && now.seen === seen ? { ...now, isHidden: true } : now)) }
}
