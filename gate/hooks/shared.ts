import type { Check, Evidence, Known, Pull, Review, Seen, WorkflowRun } from '../types'
import { isSha } from './commands'
import { parsePause } from './limits'
import type { Pause } from './limits'
import type { RepoName } from './merge'

/**
 * The mod's own store, which every session on this machine shares. Each call may reject; the functions here turn that
 * into "nothing there", so a session whose store cannot be used reads alone.
 */
export type Store = {
  /** The value without its version, which never writes. */
  peek: (key: string) => Promise<unknown>
  load: (key: string) => Promise<{ value: unknown; version: number }>
  /** Writes only while the key stands at `version`; answers the new version, or null when another write was first. */
  save: (key: string, value: unknown, version: number) => Promise<number | null>
  drop: (key: string, version: number) => Promise<void>
  keys: () => Promise<string[]>
}

/** What a shared reading is filed under: one repository and one branch. */
export type Spot = RepoName & { branch: string }

/** A session that died while reading blocks the others for this long at most. A reading is three commands in a row, 30 seconds each at most. */
export const CLAIM_MS = 120_000
const KEPT_MS = 24 * 60 * 60_000
/** One reading may take this much of the store's 4 MiB; a longer one is not shared. */
const LONGEST = 200_000
const FORM = 1

function keyOf(kind: 'reading' | 'claim', spot: Spot): string {
  return `${kind} ${spot.host}/${spot.owner}/${spot.repo} ${spot.branch}`
}

// The grammar of a stored reading. A field that is missing or of another kind drops the whole of it.
type Is<T> = (value: unknown) => value is T
type Fields = Readonly<Record<string, Is<unknown>>>

const isText: Is<string> = (value): value is string => typeof value === 'string'
const isFlag: Is<boolean> = (value): value is boolean => typeof value === 'boolean'
const isNumber: Is<number> = (value): value is number => typeof value === 'number' && Number.isFinite(value)
const isHead: Is<string> = (value): value is string => typeof value === 'string' && isSha(value)
const isNull: Is<null> = (value): value is null => value === null

function either<A, B>(one: Is<A>, other: Is<B>): Is<A | B> {
  return (value): value is A | B => one(value) || other(value)
}

function oneOf<T extends string>(...words: readonly T[]): Is<T> {
  return (value): value is T => (words as readonly unknown[]).includes(value)
}

function listOf<T>(row: Is<T>): Is<T[]> {
  return (value): value is T[] => Array.isArray(value) && value.every(row)
}

function shape<T>(fields: Fields): Is<T> {
  return (value): value is T =>
    typeof value === 'object' && value !== null && !Array.isArray(value) && Object.entries(fields).every(([name, is]) => is((value as Record<string, unknown>)[name]))
}

function knownOf<T>(is: Is<T>): Is<Known<T>> {
  return either(shape<{ known: true; value: T }>({ known: (value): value is true => value === true, value: is }), shape<{ known: false; why: string }>({ known: (value): value is false => value === false, why: isText }))
}

const isReview = shape<Review>({ by: isText, state: oneOf('approved', 'changes', 'commented', 'dismissed', 'pending', 'unknown'), at: isText, head: either(isHead, isNull) })
const isPull = shape<Pull>({
  ref: shape({ host: isText, owner: isText, repo: isText, number: isNumber }),
  title: isText,
  url: isText,
  state: oneOf('open', 'merged', 'closed'),
  isDraft: isFlag,
  head: isHead,
  branch: isText,
  base: isText,
  author: isText,
  mergeState: isText,
  reviews: knownOf(listOf(isReview)),
})
const isCheck = shape<Check>({
  name: isText,
  app: isText,
  suite: either(isNumber, isNull),
  status: isText,
  conclusion: either(isText, isNull),
  startedAt: isText,
  completedAt: isText,
})
const isRun = shape<WorkflowRun>({ id: isNumber, suite: either(isNumber, isNull), workflow: isNumber, name: isText, event: isText, status: isText, conclusion: either(isText, isNull) })
const isEvidence = shape<Evidence>({
  pull: isPull,
  local: isNull,
  checks: knownOf(listOf(isCheck)),
  statuses: knownOf(listOf(isCheck)),
  runs: knownOf(listOf(isRun)),
  lastRunHead: either(isHead, isNull),
  summary: isText,
  isSummary: isFlag,
})
const isSeen = shape<Seen>({
  found: either(shape({ kind: oneOf('pull'), evidence: isEvidence }), shape({ kind: oneOf('no-pull'), branch: isText })),
  at: isNumber,
  askedAt: isNumber,
  changedAt: isNumber,
  movedAt: either(isNumber, isNull),
  looks: isNumber,
  failures: isNumber,
})

/** The head GitHub holds for the pull request, or null when the branch has none. */
export function headOf(seen: Seen | null): string | null {
  return seen !== null && seen.found.kind === 'pull' ? seen.found.evidence.pull.head : null
}

/** Whether a pull request's address is in that repository, whose name is in lower case. */
export function isSame(ref: RepoName, place: RepoName): boolean {
  return ref.host.toLowerCase() === place.host && ref.owner.toLowerCase() === place.owner && ref.repo.toLowerCase() === place.repo
}

/** A reading as it is stored: whose it is, for which head, and the reading. Null for one that belongs elsewhere. */
export function sharedOf(seen: Seen, spot: Spot): Record<string, unknown> | null {
  if (seen.found.kind === 'no-remote') return null
  if (seen.found.kind === 'pull' && !isSame(seen.found.evidence.pull.ref, spot)) return null
  return { form: FORM, host: spot.host, owner: spot.owner, repo: spot.repo, branch: spot.branch, head: headOf(seen), askedAt: seen.askedAt, seen }
}

/** A stored reading, or null when it does not parse, is another branch's, names another head than it holds, or is too old. */
export function parseShared(value: unknown, spot: Spot, now: number, longestMs: number): Seen | null {
  if (typeof value !== 'object' || value === null) return null
  const { form, host, owner, repo, branch, head, seen } = value as Record<string, unknown>
  if (form !== FORM || host !== spot.host || owner !== spot.owner || repo !== spot.repo || branch !== spot.branch) return null
  if (!isSeen(seen) || head !== headOf(seen)) return null
  if (seen.found.kind === 'pull' && !isSame(seen.found.evidence.pull.ref, spot)) return null
  if (seen.found.kind === 'no-pull' && seen.found.branch !== spot.branch) return null
  return seen.at <= seen.askedAt && seen.askedAt <= now && now - seen.at <= longestMs ? seen : null
}

export async function loadShared(store: Store, spot: Spot, now: number, longestMs: number): Promise<Seen | null> {
  try {
    return parseShared(await store.peek(keyOf('reading', spot)), spot, now, longestMs)
  } catch {
    return null
  }
}

/** Keeps a reading for the other sessions, unless one of them has asked GitHub later than this. */
export async function saveShared(store: Store, spot: Spot, seen: Seen, now: number): Promise<void> {
  const value = sharedOf(seen, spot)
  if (value === null || JSON.stringify(value).length > LONGEST) return
  try {
    const key = keyOf('reading', spot)
    const stands = await store.load(key)
    const other = parseShared(stands.value, spot, now, KEPT_MS)
    if (other === null || other.askedAt <= seen.askedAt) await store.save(key, value, stands.version)
  } catch {
    // The others then read for themselves.
  }
}

/** `held`: another session is reading. `alone`: the store cannot say, so this session reads by itself. */
export type Claim = { kind: 'taken'; version: number } | { kind: 'held' } | { kind: 'alone' }

/** Takes the right to ask GitHub about this branch for a while. Of two sessions that want it at once, one gets it. */
export async function takeClaim(store: Store, spot: Spot, now: number): Promise<Claim> {
  try {
    const key = keyOf('claim', spot)
    const { value, version } = await store.load(key)
    const until = typeof value === 'object' && value !== null ? (value as { until?: unknown }).until : null
    if (isNumber(until) && until > now && until <= now + CLAIM_MS) return { kind: 'held' }
    const mine = await store.save(key, { until: now + CLAIM_MS }, version)
    return mine === null ? { kind: 'held' } : { kind: 'taken', version: mine }
  } catch {
    return { kind: 'alone' }
  }
}

export async function dropClaim(store: Store, spot: Spot, version: number): Promise<void> {
  try {
    await store.drop(keyOf('claim', spot), version)
  } catch {
    // It ends by itself.
  }
}

export async function loadPause(store: Store, host: string, now: number): Promise<Pause | null> {
  try {
    return parsePause(await store.peek(`pause ${host}`), host, now)
  } catch {
    return null
  }
}

/** Tells the other sessions to wait too; `null` once GitHub has answered again. */
export async function savePause(store: Store, host: string, pause: Pause | null): Promise<void> {
  try {
    const { value, version } = await store.load(`pause ${host}`)
    if (pause !== null) await store.save(`pause ${host}`, pause, version)
    else if (value !== undefined) await store.drop(`pause ${host}`, version)
  } catch {
    // They find out by themselves.
  }
}

/** Removes what no session has written to for a day. */
export async function prune(store: Store, now: number): Promise<void> {
  try {
    for (const key of await store.keys()) {
      const { value, version } = await store.load(key)
      const { askedAt, until } = typeof value === 'object' && value !== null ? (value as { askedAt?: unknown; until?: unknown }) : {}
      const last = isNumber(askedAt) ? askedAt : until
      if (!isNumber(last) || now - last > KEPT_MS) await store.drop(key, version)
    }
  } catch {
    // The next session tries again.
  }
}
