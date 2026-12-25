// The open asks as the band counts them, and the entry the sessions share. Pure: nothing here reads or writes.
import type { AskClaim, AskMark, AskReading, BandAsks } from '../types'
import { ASK_LIMIT } from './cli'
import { ageOf, thousands } from './model'

/** How long one reading serves every session on the same ledger, and the longest a session may hold the turn to read. */
export const ASK_MS = 60_000
/** How soon a session looks at the shared entry again while another one is reading, or when a reading is due by then. */
export const LOOK_MS = 5_000

/** The latest instant a Date can hold; a time past it would throw when it is drawn. */
const LAST_MS = 8.64e15

/** What the entry of one ledger holds: the last good reading, and which session is reading until when. */
export type Shared = { reading: AskReading | null; claim: AskClaim | null }

const NOTHING: Shared = { reading: null, claim: null }
const VERSION = 1

type Json = Record<string, unknown>

/** An object with exactly these keys, else null. */
function exactly(value: unknown, keys: readonly string[]): Json | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const own = Object.keys(value)
  return own.length === keys.length && keys.every(key => own.includes(key)) ? (value as Json) : null
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= LAST_MS
}

/** The store key of the ledger whose database is at `path`: a digest, so the store never holds the path. */
export async function keyFor(path: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path))
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return `asks-${VERSION}:${hex}`
}

/** True for a path that names the same file from every folder. */
export function isAbsolute(path: string): boolean {
  return /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(path)
}

/** A claim as `{by, until}`; null for any other form, and for an end further off than a claim can last. */
function parseClaim(value: unknown, now: number): AskClaim | null {
  const claim = exactly(value, ['by', 'until'])
  if (claim === null || typeof claim.by !== 'string' || claim.by === '' || !isTime(claim.until) || claim.until > now + ASK_MS) return null
  return { by: claim.by, until: claim.until }
}

function parseMarks(value: unknown): AskMark[] | null {
  if (!Array.isArray(value) || value.length > ASK_LIMIT) return null
  const marks: AskMark[] = []
  let last = 0
  for (const one of value as unknown[]) {
    if (!Array.isArray(one) || one.length !== 2) return null
    const [id, at] = one as [unknown, unknown]
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= last || !(at === null || isTime(at))) return null
    marks.push({ id, at })
    last = id
  }
  return marks
}

/**
 * The shared entry, `{v, readAt, asks: [[id, time], ...], claim}`: ids rising, times in milliseconds or null. An entry of
 * any other form, of another version or read in the future counts for nothing. A claim that is not one, or that ends
 * later than any claim could, has ended; the reading beside it stands.
 */
export function parseShared(value: unknown, now: number): Shared {
  const entry = exactly(value, ['v', 'readAt', 'asks', 'claim'])
  if (entry === null || entry.v !== VERSION) return NOTHING
  const claim = parseClaim(entry.claim, now)
  if (entry.readAt === null && entry.asks === null) return { reading: null, claim }
  const asks = parseMarks(entry.asks)
  if (asks === null || !isTime(entry.readAt) || entry.readAt > now) return NOTHING
  // A list as long as the ledger ever gives may have been cut short; the entry needs no word of its own for that.
  return { reading: { readAt: entry.readAt, asks, isCut: asks.length === ASK_LIMIT }, claim }
}

/** What is written to the store: ids, times and the claim, and nothing an ask says. */
export function entryOf({ reading, claim }: Shared): Json {
  return {
    v: VERSION,
    readAt: reading === null ? null : reading.readAt,
    asks: reading === null ? null : reading.asks.map(one => [one.id, one.at]),
    claim: claim === null ? null : { by: claim.by, until: claim.until },
  }
}

/** False for a reading the entry cannot say in full: cut short, but with fewer asks than the ledger was asked for. */
export function canShare(reading: AskReading): boolean {
  return !reading.isCut || reading.asks.length === ASK_LIMIT
}

/** How long a session has the turn to read for, from `now`; 0 when nobody is reading. */
function claimedFor({ claim }: Shared, now: number): number {
  return claim === null ? 0 : Math.max(0, claim.until - now)
}

/** Milliseconds until the ledger is to be read again: 0 when the last reading has served its time and nobody is reading. */
export function waitFor(shared: Shared, now: number): number {
  const fresh = shared.reading === null ? 0 : Math.max(0, shared.reading.readAt + ASK_MS - now)
  return Math.max(fresh, claimedFor(shared, now))
}

/** When to look at the entry again before the next interval, or null: soon while another session reads, and at the moment a reading falls due. */
export function lookIn(shared: Shared, now: number): number | null {
  const wait = waitFor(shared, now)
  if (claimedFor(shared, now) > 0) return Math.min(wait, LOOK_MS)
  return wait <= LOOK_MS ? wait : null
}

/**
 * How many asks of `reading` are new to this session. After its first reading: those with a higher id than any it has
 * seen, the ledger's ids only ever rising. In its first one: those asked since the session began, so none that was
 * already open. A cut list hides the newest asks, so what appears behind one is not known to be new.
 */
export function countNew(held: BandAsks, reading: AskReading, now: number): number {
  const { seen, startedAt } = held
  if (seen === null) return reading.readAt < startedAt ? 0 : reading.asks.filter(one => one.at !== null && one.at > startedAt && one.at <= now).length
  return held.reading?.isCut === true ? 0 : reading.asks.filter(one => one.id > seen).length
}

/** The session's asks after `reading`, unless it holds a later one (not one from a future the clock has left); a new ask brings a hidden band back. */
export function take(held: BandAsks, reading: AskReading, now: number): { held: BandAsks; fresh: number } {
  if (held.reading !== null && held.reading.readAt <= now && reading.readAt < held.reading.readAt) return { held, fresh: 0 }
  const fresh = countNew(held, reading, now)
  // A reading from before the session began does not tell which asks were open when it did.
  const isFirst = held.seen === null && reading.readAt < held.startedAt
  const seen = isFirst ? null : Math.max(held.seen ?? 0, ...reading.asks.slice(-1).map(one => one.id))
  return { held: { ...held, reading, seen, isHidden: held.isHidden && fresh === 0 }, fresh }
}

/** `3 open asks, the oldest waiting 2d`; with `read 12m ago` once the reading is older than two intervals; null for none. */
export function bandText(reading: AskReading, now: number): string | null {
  const count = reading.asks.length
  if (count === 0) return null
  const times = reading.asks.flatMap(one => (one.at === null ? [] : [one.at]))
  const age = times.length === 0 ? null : ageOf(new Date(Math.min(...times)).toISOString(), now)
  const waiting = age === null ? '' : age === 'now' ? ', just asked' : count === 1 ? `, waiting ${age}` : `, the oldest waiting ${age}`
  const old = now - reading.readAt > 2 * ASK_MS ? ` · read ${ageOf(new Date(reading.readAt).toISOString(), now)} ago` : ''
  return `${reading.isCut ? 'at least ' : ''}${thousands(count)} open ${count === 1 ? 'ask' : 'asks'}${waiting}${old}`
}

export function toastText(fresh: number): string {
  return fresh === 1 ? 'A new ask is waiting: /ledger needs' : `${thousands(fresh)} new asks are waiting: /ledger needs`
}
