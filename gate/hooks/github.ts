import type { Check, Known, Pull, PullRef, Review, ReviewState, WorkflowRun } from '../types'
import { isBranch, isHost, isOwner, isRepo, isSha } from './commands'

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function known<T>(value: T): Known<T> {
  return { known: true, value }
}

export function unknown(why: string): { known: false; why: string } {
  return { known: false, why }
}

/** One line of someone else's text, safe to draw: control and direction-changing characters become spaces. */
export function clean(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
}

function whole(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function parseJson(stdout: string): Known<unknown> {
  try {
    return known(JSON.parse(stdout) as unknown)
  } catch {
    return unknown('the answer was not JSON')
  }
}

/** `https://<host>/<owner>/<repo>/pull/<number>`, with nothing after it but a slash, a tab name, a query or a fragment. */
export function parsePullUrl(text: string): PullRef | null {
  const match = /^https:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s]+)\/pull\/([1-9][0-9]{0,9})(?:[/?#]\S*)?$/.exec(text)
  if (match === null) return null
  const [, host = '', owner = '', repo = '', number = ''] = match
  if (!isHost(host) || !isOwner(owner) || !isRepo(repo)) return null
  return { host, owner, repo, number: Number(number) }
}

const REVIEW_STATES: Readonly<Record<string, ReviewState>> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes',
  COMMENTED: 'commented',
  DISMISSED: 'dismissed',
  PENDING: 'pending',
}

function login(value: unknown): string {
  const name = isObject(value) ? clean(value.login) : ''
  return name === '' ? 'a deleted account' : name
}

function parseReviews(value: unknown): Known<Review[]> {
  if (!Array.isArray(value)) return unknown('the answer held no list of reviews')
  const reviews: Review[] = []
  for (const row of value) {
    if (!isObject(row)) return unknown('a review could not be read')
    const oid = isObject(row.commit) ? row.commit.oid : null
    const word = typeof row.state === 'string' && Object.hasOwn(REVIEW_STATES, row.state) ? REVIEW_STATES[row.state] : undefined
    reviews.push({
      by: login(row.author),
      state: word ?? 'unknown',
      at: clean(row.submittedAt),
      head: typeof oid === 'string' && isSha(oid) ? oid : null,
    })
  }
  return known(reviews)
}

const PULL_STATES: Readonly<Record<string, Pull['state']>> = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' }

/** The answer of `gh pr view --json`. A field the gate rests on that is missing or odd makes the whole answer unknown. */
export function parsePull(data: unknown): Known<Pull> {
  if (!isObject(data)) return unknown('the pull request came back in a form this mod does not know')
  const ref = parsePullUrl(typeof data.url === 'string' ? data.url : '')
  if (ref === null || ref.number !== data.number) return unknown('the pull request came back without its address')
  const state = typeof data.state === 'string' && Object.hasOwn(PULL_STATES, data.state) ? PULL_STATES[data.state] : undefined
  if (state === undefined) return unknown('the pull request came back without its state')
  if (typeof data.isDraft !== 'boolean') return unknown('the pull request came back without saying whether it is a draft')
  if (typeof data.headRefOid !== 'string' || !isSha(data.headRefOid)) return unknown('the pull request came back without its head')
  return known({
    ref,
    title: clean(data.title),
    url: `https://${ref.host}/${ref.owner}/${ref.repo}/pull/${ref.number}`,
    state,
    isDraft: data.isDraft,
    head: data.headRefOid,
    branch: typeof data.headRefName === 'string' && isBranch(data.headRefName) ? data.headRefName : '',
    base: clean(data.baseRefName),
    author: login(data.author),
    mergeState: clean(data.mergeStateStatus),
    reviews: parseReviews(data.reviews),
  })
}

/** One page of a list GitHub counts: its rows, and how many there are in all. */
export type Page<T> = { rows: T[]; total: number }

function page<T>(data: unknown, key: string, row: (value: Json) => T | null): Known<Page<T>> {
  if (!isObject(data)) return unknown('the answer came back in a form this mod does not know')
  const total = whole(data.total_count)
  const list = data[key]
  if (total === null || !Array.isArray(list)) return unknown('the answer came back in a form this mod does not know')
  const rows: T[] = []
  for (const value of list) {
    const one = isObject(value) ? row(value) : null
    if (one === null) return unknown('a row of the answer is not for the commit that was asked about, or could not be read')
    rows.push(one)
  }
  return known({ rows, total })
}

/** Check runs. A row for any other commit than `sha` makes the page unknown. */
export function parseChecks(data: unknown, sha: string): Known<Page<Check>> {
  return page(data, 'check_runs', row => {
    if (row.head_sha !== sha || clean(row.name) === '' || typeof row.status !== 'string') return null
    return {
      name: clean(row.name),
      app: isObject(row.app) ? clean(row.app.slug) || clean(row.app.name) : '',
      suite: isObject(row.check_suite) ? whole(row.check_suite.id) : null,
      status: clean(row.status),
      conclusion: typeof row.conclusion === 'string' ? clean(row.conclusion) : null,
      startedAt: clean(row.started_at),
      completedAt: clean(row.completed_at),
    }
  })
}

/** Commit statuses, the older kind of check. The answer names the commit once, for all of them. */
export function parseStatuses(data: unknown, sha: string): Known<Page<Check>> {
  if (isObject(data) && data.sha !== sha) return unknown('the statuses that came back are for another commit')
  return page(data, 'statuses', row => {
    if (clean(row.context) === '' || typeof row.state !== 'string') return null
    const isPending = row.state === 'pending'
    return {
      name: clean(row.context),
      app: 'status',
      suite: null,
      status: isPending ? 'pending' : 'completed',
      conclusion: isPending ? null : clean(row.state),
      startedAt: clean(row.created_at),
      completedAt: isPending ? '' : clean(row.updated_at),
    }
  })
}

/** Workflow runs. A run for any other commit than `sha` makes the page unknown. */
export function parseRuns(data: unknown, sha: string): Known<Page<WorkflowRun>> {
  return page(data, 'workflow_runs', row => {
    const id = whole(row.id)
    const workflow = whole(row.workflow_id)
    if (row.head_sha !== sha || id === null || workflow === null || typeof row.status !== 'string') return null
    return {
      id,
      suite: whole(row.check_suite_id),
      workflow,
      name: clean(row.name) || 'a workflow',
      event: clean(row.event),
      status: clean(row.status),
      conclusion: typeof row.conclusion === 'string' ? clean(row.conclusion) : null,
    }
  })
}

/** The commit of the newest run in the answer, or null. */
export function parseLastRunHead(data: unknown): string | null {
  const list = isObject(data) ? data.workflow_runs : null
  const first: unknown = Array.isArray(list) ? list[0] : null
  const head = isObject(first) ? first.head_sha : null
  return typeof head === 'string' && isSha(head) ? head : null
}
