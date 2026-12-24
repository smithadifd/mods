// One session's reading, as the mod's store holds it: its type, its one writer
// and its one strict parser. Nothing else builds or takes apart a stored value.

/** Raise it with any change to the fields below: a parser drops every version but its own. */
export const VERSION = 1

/** A session's reading sits under this prefix and its session id. */
export const KEY_PREFIX = 'reading:'

/** An unchanged session writes this often, so a reader can tell it is alive. */
export const INTERVAL_MS = 60_000

/** Three missed intervals: the session behind the reading has most likely died, or its machine slept. */
export const STALE_MS = 3 * INTERVAL_MS

/** A reading written longer ago than this is removed by the next session that starts. */
export const MAX_AGE_MS = 24 * 60 * 60_000

export type State = 'busy' | 'waiting' | 'idle'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | number

/** What the store holds. A field Claude Code did not report is absent, never null or zero. */
export type Stored = {
  version: typeof VERSION
  /** The session's project folder, a full path. */
  folder: string
  model?: string
  /** The effort of the session's last request, while the model is still the one it went to. */
  effort?: Effort
  /** Tokens in the context at the last response. */
  tokens?: number
  /** The model's context window, in tokens. */
  window?: number
  state?: State
  /** Claude Code's own estimate at list price, in US dollars: not a charge. */
  costEstimateUsd?: number
  /** When the session last did something, in milliseconds since the epoch. */
  lastActivityAt: number
  /** When this was written, in milliseconds since the epoch. */
  writtenAt: number
}

export type Reading = Stored & { sessionId: string }

type Field = keyof Stored

const STATES: readonly unknown[] = ['busy', 'waiting', 'idle'] satisfies State[]
const LEVELS: readonly unknown[] = ['low', 'medium', 'high', 'xhigh', 'max'] satisfies Effort[]
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/
const FULL_PATH = /^(\/|[A-Za-z]:[\\/]|\\\\)/
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

function isLine(value: unknown, longest: number): value is string {
  return typeof value === 'string' && value !== '' && value.length <= longest && !CONTROL.test(value)
}

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

/** The whole format: the writer copies these fields and no others, the parser accepts these and no others. */
const FIELDS: Record<Field, { isRequired: boolean; holds: (value: unknown) => boolean }> = {
  version: { isRequired: true, holds: value => value === VERSION },
  folder: { isRequired: true, holds: value => isLine(value, 4096) && FULL_PATH.test(value) },
  model: { isRequired: false, holds: value => isLine(value, 200) },
  effort: { isRequired: false, holds: value => LEVELS.includes(value) || Number.isFinite(value) },
  tokens: { isRequired: false, holds: isCount },
  window: { isRequired: false, holds: value => isCount(value) && value > 0 },
  state: { isRequired: false, holds: value => STATES.includes(value) },
  costEstimateUsd: { isRequired: false, holds: value => Number.isFinite(value) && (value as number) >= 0 },
  lastActivityAt: { isRequired: true, holds: isCount },
  writtenAt: { isRequired: true, holds: isCount },
}

const NAMES = Object.keys(FIELDS) as Field[]

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The store key of a session's reading, or null for an id that is not a plain word. */
export function keyOf(sessionId: unknown): string | null {
  return typeof sessionId === 'string' && SESSION_ID.test(sessionId) ? KEY_PREFIX + sessionId : null
}

/**
 * The value to store. A figure that is missing or not of its kind is left out;
 * without a folder or a time there is no reading, and the answer is null.
 */
export function toStored(figures: Readonly<Partial<Record<Exclude<Field, 'version'>, unknown>>>): Stored | null {
  const given: Partial<Record<Field, unknown>> = { ...figures, version: VERSION }
  const stored: Partial<Record<Field, unknown>> = {}
  for (const name of NAMES) {
    if (FIELDS[name].holds(given[name])) stored[name] = given[name]
    else if (FIELDS[name].isRequired) return null
  }
  return stored as Stored
}

/**
 * The reading under `key`, or null for anything that is not one: another key,
 * another version, a field missing, unknown or of the wrong kind, an activity
 * later than the write.
 */
export function parseReading(key: string, value: unknown): Reading | null {
  const sessionId = key.slice(KEY_PREFIX.length)
  if (keyOf(sessionId) !== key || !isObject(value)) return null
  if (!Object.keys(value).every(name => Object.hasOwn(FIELDS, name))) return null
  for (const name of NAMES) {
    if (Object.hasOwn(value, name) ? !FIELDS[name].holds(value[name]) : FIELDS[name].isRequired) return null
  }
  const stored = value as Stored
  return stored.lastActivityAt <= stored.writtenAt ? { ...stored, sessionId } : null
}

/** The session behind this reading has stopped writing: it died without an end, or its machine sleeps. */
export function isStale(reading: Reading, now: number): boolean {
  return now - reading.writtenAt > STALE_MS
}

/**
 * Whether a stored value is past the age at which any session may remove it.
 * It asks for the time of the write alone, so the reading of a newer version
 * keeps its full time too. A value with no such time has no known age: it stays.
 */
export function isPastAge(value: unknown, now: number): boolean {
  return isObject(value) && isCount(value.writtenAt) && now - value.writtenAt > MAX_AGE_MS
}
