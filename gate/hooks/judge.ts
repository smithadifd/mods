import type { Check, Evidence, Known, Pull, Review, Stamped } from '../types'
import { known, unknown } from './github'
import { DEFAULT_RUNNING_MS, DEFAULT_SLOW_MS, loginKey } from './options'
import type { Options } from './options'

/** Only `green` counts as green. `other` is a job that ended without passing or failing: skipped, cancelled, neutral, stale. */
export type Tone = 'green' | 'red' | 'waiting' | 'other' | 'unknown'

const WAITING: Readonly<Record<string, string>> = {
  queued: 'queued',
  in_progress: 'running',
  waiting: 'waiting',
  requested: 'requested',
  pending: 'pending',
}

const ENDED: Readonly<Record<string, readonly [Tone, string]>> = {
  success: ['green', 'passed'],
  failure: ['red', 'failed'],
  error: ['red', 'error'],
  timed_out: ['red', 'timed out'],
  action_required: ['red', 'needs action'],
  startup_failure: ['red', 'did not start'],
  cancelled: ['other', 'cancelled'],
  skipped: ['other', 'skipped'],
  neutral: ['other', 'neutral'],
  stale: ['other', 'stale'],
}

/** What a status and a conclusion come to. Any word that is not on GitHub's list is not known, never green. */
export function toneOf(status: string, conclusion: string | null): { tone: Tone; word: string } {
  if (status !== 'completed') {
    return Object.hasOwn(WAITING, status) ? { tone: 'waiting', word: WAITING[status] ?? '' } : { tone: 'unknown', word: 'not known' }
  }
  const ended = conclusion !== null && Object.hasOwn(ENDED, conclusion) ? ENDED[conclusion] : undefined
  return ended === undefined ? { tone: 'unknown', word: 'not known' } : { tone: ended[0], word: ended[1] }
}

export type JobRow = {
  name: string
  /** The workflow and its event, or the app. */
  from: string
  tone: Tone
  word: string
  tookMs: number | null
  /** False for a job the Jobs option leaves out: listed, never counted. */
  isGate: boolean
}

export type Jobs = {
  rows: JobRow[]
  /** How many jobs gate, how many of those are green, and how many were skipped. */
  total: number
  green: number
  skipped: number
  /** Earlier runs of a workflow that ran again on the same head; their jobs are not listed. */
  earlierRuns: number
  /** True while these come from GitHub's short list, which is never enough for a tick. */
  isSummary: boolean
  /** With jobs named: why a workflow leaves open whether one of them is still to come. Never counted as a job. */
  open: string[]
}

const ORDER: Readonly<Record<Tone, number>> = { red: 0, unknown: 1, waiting: 2, other: 3, green: 4 }

export function short(sha: string): string {
  return sha.slice(0, 7)
}

function took(check: Check): number | null {
  if (check.conclusion === 'skipped') return null
  const ms = Date.parse(check.completedAt) - Date.parse(check.startedAt)
  return Number.isFinite(ms) && ms >= 0 ? ms : null
}

/**
 * The jobs of the pull request's head. Not known when any of the three reads is not known, and when nothing at all ran
 * on this head: no evidence is never a pass.
 */
export function jobsOf(evidence: Evidence, options: Options): Known<Jobs> {
  const { checks, statuses, runs, pull, lastRunHead } = evidence
  if (!checks.known) return checks
  if (!statuses.known) return statuses
  if (!runs.known) return runs

  // A workflow that ran again for the same event is judged by its newest run on this head.
  const newest = new Map<string, number>()
  for (const run of runs.value) {
    const key = `${run.workflow} ${run.event}`
    newest.set(key, Math.max(run.id, newest.get(key) ?? 0))
  }
  const kept = runs.value.filter(run => newest.get(`${run.workflow} ${run.event}`) === run.id)
  const left = runs.value.filter(run => !kept.includes(run))
  const leftSuites = new Set(left.map(run => run.suite).filter(suite => suite !== null))

  const isGate = (name: string): boolean => options.jobs.length === 0 || options.jobs.includes(name)
  const rows: JobRow[] = []
  const tonesOf = new Map<number, Tone[]>()
  for (const check of [...checks.value, ...statuses.value]) {
    if (check.suite !== null && leftSuites.has(check.suite)) continue
    const run = check.suite === null ? undefined : kept.find(one => one.suite === check.suite)
    const { tone, word } = toneOf(check.status, check.conclusion)
    if (check.suite !== null) tonesOf.set(check.suite, [...(tonesOf.get(check.suite) ?? []), tone])
    rows.push({ name: check.name, from: run === undefined ? check.app : `${run.name}, ${run.event}`, tone, word, tookMs: took(check), isGate: isGate(check.name) })
  }

  // A run can be unfinished, or have ended badly, while every job it lists is green: later jobs are listed only once
  // they start, and a run waiting for approval lists none. Such a run gets a row of its own. That row gates only where
  // no jobs are named; where they are, a run that can still start one of them, or that never got to its jobs, is said.
  const open: string[] = []
  for (const run of kept) {
    const tones = run.suite === null ? [] : (tonesOf.get(run.suite) ?? [])
    const whole = toneOf(run.status, run.conclusion)
    if (options.jobs.length > 0) {
      if (run.status !== 'completed') open.push(`the workflow ${brief(run.name)} has not finished (${whole.word}) and may still start a job that gates`)
      else if (whole.tone !== 'green' && tones.length === 0) open.push(`the workflow ${brief(run.name)} ended without listing a job (${whole.word})`)
    }
    const isShown = whole.tone === 'green' ? tones.length > 0 : tones.some(tone => tone !== 'green')
    if (isShown) continue
    const row = whole.tone === 'green' ? { tone: 'unknown' as const, word: 'no jobs' } : whole
    rows.push({ name: `${run.name} (the run itself)`, from: run.event, ...row, tookMs: null, isGate: options.jobs.length === 0 })
  }

  if (rows.length === 0) {
    return unknown(lastRunHead === null || lastRunHead === pull.head ? 'nothing has run on this head' : `nothing has run on this head; the branch's last run was for ${short(lastRunHead)}`)
  }
  for (const name of options.jobs) {
    if (!rows.some(row => row.name === name)) rows.push({ name, from: 'named in the options', tone: 'unknown', word: 'not seen', tookMs: null, isGate: true })
  }
  rows.sort((a, b) => Number(b.isGate) - Number(a.isGate) || ORDER[a.tone] - ORDER[b.tone] || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const gates = rows.filter(row => row.isGate)
  return known({
    rows,
    total: gates.length,
    green: gates.filter(row => row.tone === 'green').length,
    skipped: gates.filter(row => row.word === 'skipped').length,
    earlierRuns: left.length,
    isSummary: evidence.isSummary,
    open,
  })
}

/** Where one reviewer stands: their last approval or request for changes, else their last comment. */
export type ReviewRow = { by: string; family: string | null; state: Review['state']; head: string | null; isOnHead: boolean; at: string }

export function reviewsOf(pull: Pull, options: Options): Known<ReviewRow[]> {
  if (!pull.reviews.known) return pull.reviews
  const latest = new Map<string, Review>()
  const sorted = pull.reviews.value.filter(one => one.state !== 'pending').sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  for (const review of sorted) {
    const key = loginKey(review.by)
    const before = latest.get(key)
    // As on GitHub, a later comment does not take back an approval or a request for changes.
    if (review.state === 'commented' && before !== undefined && before.state !== 'commented') continue
    latest.set(key, review)
  }
  const rows = [...latest.entries()].map(
    ([key, review]): ReviewRow => ({
      by: review.by,
      family: options.families.find(one => one.members.includes(key))?.label ?? null,
      state: review.state,
      head: review.head,
      isOnHead: review.head === pull.head,
      at: review.at,
    }),
  )
  return known(rows.reverse())
}

/** The head moved after the last review: who gave it, on which commit. `key` names this one move. */
export type Moved = { by: string; from: string; to: string; key: string }

export function movedOf(pull: Pull): Moved | null {
  if (!pull.reviews.known || pull.state !== 'open') return null
  const given = pull.reviews.value.filter(one => one.state !== 'pending' && one.state !== 'dismissed')
  // The author answering a reviewer is filed as a review too; it counts only where the author is the one reviewer.
  const others = given.filter(one => loginKey(one.by) !== loginKey(pull.author))
  const list = others.length > 0 ? others : given
  const last = list.reduce<Review | null>((best, one) => (best === null || one.at >= best.at ? one : best), null)
  if (last === null || last.head === null || last.head === pull.head) return null
  return { by: last.by, from: last.head, to: pull.head, key: `${pull.url} ${last.head} ${pull.head}` }
}

/** `bad` keeps the gate shut, `unknown` could not be told, `note` is worth saying and changes nothing. */
export type Reason = { kind: 'bad' | 'unknown' | 'note'; text: string }
export type Standing = 'ready' | 'not-ready' | 'not-known'
export type Judged = {
  standing: Standing
  reasons: Reason[]
  jobs: Known<Jobs>
  reviews: Known<ReviewRow[]>
  moved: Moved | null
}

export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** A name short enough to stand inside a sentence. */
function brief(name: string): string {
  return name.length > 32 ? `${name.slice(0, 31)}…` : name
}

/** The jobs that are not green, by name and what they came to. */
function notGreen(jobs: Jobs): string {
  const rows = jobs.rows.filter(row => row.isGate && row.tone !== 'green')
  const shown = rows.slice(0, 3).map(row => `${brief(row.name)} ${row.word}`)
  const more = rows.length - shown.length
  return `${rows.length} of ${count(jobs.total, 'job')} not green: ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

const GITHUB_SAYS: Readonly<Record<string, string>> = {
  BLOCKED: 'GitHub says the branch rules are not met',
  BEHIND: 'GitHub says the branch is behind its base',
  DIRTY: 'GitHub says there is a conflict with the base',
}

/** Said of a merge command: its own merge may be the one that was read. */
export const MERGED = 'the pull request was already merged when it was read'

/**
 * The whole gate. `ready` takes every part being known and none of them bad: anything unread leaves it `not-known`,
 * and any one bad part shuts it whatever else is unread.
 */
export function judge(evidence: Evidence, options: Options): Judged {
  const { pull, local } = evidence
  const jobs = jobsOf(evidence, options)
  const reviews = reviewsOf(pull, options)
  const moved = movedOf(pull)
  const reasons: Reason[] = []
  const bad = (text: string): void => void reasons.push({ kind: 'bad', text })
  const unread = (text: string): void => void reasons.push({ kind: 'unknown', text })

  if (pull.state === 'closed') bad('the pull request is closed')
  if (pull.state === 'merged') unread(MERGED)
  if (pull.isDraft) bad('it is still a draft')

  if (!jobs.known) unread(`jobs not known: ${jobs.why}`)
  else if (jobs.value.green !== jobs.value.total || jobs.value.total === 0) bad(notGreen(jobs.value))
  else if (jobs.value.isSummary) unread('some checks are still running; every job is read in full once they end')
  if (jobs.known) for (const text of jobs.value.open) unread(text)

  if (!reviews.known) unread(`reviews not known: ${reviews.why}`)
  else {
    for (const row of reviews.value) {
      if (row.state === 'changes') bad(`${row.by} asked for changes`)
      if (row.state === 'unknown') unread(`${row.by} gave a review of a kind this mod does not know`)
    }
    const approved = reviews.value.filter(row => row.state === 'approved' && row.isOnHead)
    if (moved !== null) bad(`the head moved after the last review, from ${short(moved.from)} to ${short(moved.to)}`)
    if (options.families.length === 0 && approved.length === 0) bad('nobody has approved this head')
    for (const family of options.families) {
      if (!approved.some(row => row.family === family.label)) bad(`no approval of this head from ${family.label}`)
    }
  }
  for (const problem of options.problems) unread(problem)

  if (local !== null) {
    if (local.ahead === null || local.behind === null) unread('this folder is on another commit, and git cannot compare the two until you fetch')
    else {
      if (local.ahead > 0) bad(`${count(local.ahead, 'commit')} in this folder ${local.ahead === 1 ? 'is' : 'are'} not on the pull request`)
      if (local.behind > 0) reasons.push({ kind: 'note', text: `the pull request has ${count(local.behind, 'commit')} this folder lacks` })
    }
  }

  // Once merged, GitHub no longer says whether it would merge.
  if (pull.state === 'open') {
    const says = Object.hasOwn(GITHUB_SAYS, pull.mergeState) ? GITHUB_SAYS[pull.mergeState] : undefined
    if (says !== undefined) bad(says)
    // A draft's own word is DRAFT, and the line above says so already.
    else if (!(pull.isDraft && pull.mergeState === 'DRAFT') && !['CLEAN', 'HAS_HOOKS', 'UNSTABLE'].includes(pull.mergeState)) unread('GitHub has not said whether it can merge')
  }

  const standing: Standing = reasons.some(one => one.kind === 'bad') ? 'not-ready' : reasons.some(one => one.kind === 'unknown') ? 'not-known' : 'ready'
  return { standing, reasons, jobs, reviews, moved }
}

/** The merge command pinned to the head that was read. Text to copy: nothing in this mod runs it. */
export function mergeLine(pull: Pull): string {
  const { host, owner, repo, number } = pull.ref
  const place = host === 'github.com' ? `${owner}/${repo}` : `${host}/${owner}/${repo}`
  return `gh pr merge ${number} --repo ${place} --match-head-commit ${pull.head}`
}

/** How long a reading may be drawn as current: three slow intervals, at their default when the timer is off. */
export function staleAfter(options: Options): number {
  return 3 * (options.slowMs === 0 ? DEFAULT_SLOW_MS : options.slowMs)
}

/** From this age on, the segment says how old it is. */
export function agedAfter(options: Options): number {
  return options.runningMs === 0 ? DEFAULT_RUNNING_MS : options.runningMs
}

export function ago(ms: number): string {
  if (!Number.isFinite(ms)) return ''
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 5) return 'just now'
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  return hours < 48 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`
}

const MARKS: Readonly<Record<Tone, string>> = { green: '✓', red: '✗', waiting: '…', other: '○', unknown: '?' }

export function markOf(tone: Tone): string {
  return MARKS[tone]
}

/** The one mark for a set of jobs: the worst of them, and a tick only when every one is green and none is to come. */
export function markOfJobs(jobs: Jobs): string {
  const tones = jobs.rows.filter(row => row.isGate).map(row => row.tone)
  for (const tone of ['red', 'unknown', 'waiting', 'other'] as const) if (tones.includes(tone)) return markOf(tone)
  if (tones.length === 0) return markOf('unknown')
  return markOf(jobs.isSummary ? 'waiting' : jobs.open.length > 0 ? 'unknown' : 'green')
}

export function jobsPhrase(jobs: Known<Jobs>): string {
  if (!jobs.known) return '? jobs not known'
  const { green, total, skipped } = jobs.value
  return `${markOfJobs(jobs.value)} ${green}/${total} green${skipped > 0 ? `, ${skipped} skipped` : ''}`
}

export function reviewsPhrase(reviews: Known<ReviewRow[]>): string {
  if (!reviews.known) return 'reviews not known'
  const given = reviews.value.filter(row => row.state !== 'dismissed')
  const onHead = given.filter(row => row.isOnHead).length
  if (onHead > 0) return count(onHead, 'review')
  return given.length > 0 ? 'review outdated' : ''
}

/**
 * The status segment, or null when there is nothing to say: no repository, no branch, no pull request, or one that is
 * merged or closed.
 */
export function segmentOf(read: Stamped | null, options: Options, now: number): string | null {
  if (read === null) return null
  if (read.reading.kind === 'limited') return "gate ? not known: GitHub's request limit"
  if (read.reading.kind === 'refused') return 'gate ? not known'
  if (read.reading.kind !== 'pull' || read.reading.evidence.pull.state !== 'open') return null
  if (now - read.at > staleAfter(options)) return 'gate ? last read too long ago'
  const { evidence } = read.reading
  const { jobs, reviews } = judge(evidence, options)
  const parts = [jobsPhrase(jobs), reviewsPhrase(reviews)]
  if (evidence.pull.isDraft) parts.push('draft')
  if (evidence.local !== null && evidence.local.head !== evidence.pull.head) {
    const { ahead } = evidence.local
    if (ahead === null) parts.push('another commit here')
    else if (ahead > 0) parts.push(`${ahead} unpushed`)
  }
  if (now - read.at > agedAfter(options)) parts.push(`read ${ago(now - read.at)}`)
  return `gate ${parts.filter(part => part !== '').join(', ')}`
}
