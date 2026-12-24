/** Which of GitHub's request limits a refused question ran into: the hourly one of an interface, or the short-term one. */
export type LimitKind = 'hourly' | 'short'
export type Interface = 'graphql' | 'core'

/** Thrown in place of an answer, so that nothing of a half-made reading is drawn. */
export class Limit extends Error {
  readonly kind: LimitKind
  readonly from: Interface
  constructor(kind: LimitKind, from: Interface) {
    super(kind === 'hourly' ? "GitHub refused: this account's hourly request limit is used up" : 'GitHub refused: too many requests in a short time')
    this.name = 'Limit'
    this.kind = kind
    this.from = from
  }
}

/** The limit named in what `gh` printed on a refusal, or null when it was refused for another reason. */
export function limitIn(stderr: string): LimitKind | null {
  if (/secondary rate limit|abuse detection|\bHTTP 429\b/i.test(stderr)) return 'short'
  return /rate limit (?:already |was )?exceeded|exceeded (?:a|the|your) rate limit|\bRATE_LIMITED\b/i.test(stderr) ? 'hourly' : null
}

/** While this holds nobody asks GitHub anything. Sessions share it, since the limit is the account's. */
export type Pause = { host: string; since: number; until: number; count: number; why: string }

const FIRST_PAUSE_MS = 2 * 60_000
export const LONGEST_PAUSE_MS = 60 * 60_000
/** GitHub's hourly limit starts again within the hour; the rest is for a clock that runs a little apart. */
const LONGEST_RESET_MS = 65 * 60_000

/** When GitHub says the limit starts again, from the answer to `rate_limit`; null when it names no time to go by. */
export function parseReset(data: unknown, from: Interface, now: number): number | null {
  const resources = typeof data === 'object' && data !== null ? (data as { resources?: unknown }).resources : null
  const one = typeof resources === 'object' && resources !== null ? (resources as Record<string, unknown>)[from] : null
  if (typeof one !== 'object' || one === null) return null
  const { remaining, reset } = one as { remaining?: unknown; reset?: unknown }
  if (remaining !== 0 || typeof reset !== 'number') return null
  const at = reset * 1000
  return at > now && at <= now + LONGEST_RESET_MS ? at : null
}

/** The pause after a refusal: until the time GitHub named, else twice as long as the one before, an hour at most. */
export function pauseAfter(before: Pause | null, host: string, why: string, reset: number | null, now: number): Pause {
  const count = before === null ? 0 : before.count
  return { host, since: now, until: reset ?? now + Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** Math.min(count, 10)), count: count + 1, why }
}

export function parsePause(value: unknown, host: string, now: number): Pause | null {
  if (typeof value !== 'object' || value === null) return null
  const { host: at, since, until, count, why } = value as Record<string, unknown>
  if (at !== host || typeof since !== 'number' || typeof until !== 'number' || typeof why !== 'string') return null
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) return null
  if (since > now || until < since || until - since > LONGEST_RESET_MS || now - until > 24 * 60 * 60_000) return null
  return { host, since, until, count, why }
}
