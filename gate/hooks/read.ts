import type { ProcessRunResult } from 'claude-code'

import type { Check, Evidence, Known, Local, Pull, Reading, WorkflowRun } from '../types'
import { READS, argvFor, isHost, isOwner, isRepo, isSha } from './commands'
import type { ReadName, Slots } from './commands'
import { clean, known, parseChecks, parseJson, parseLastRunHead, parseLook, parseNamed, parseRuns, parseStatuses, unknown } from './github'
import type { Page, Summary } from './github'
import { Limit, limitIn, parseReset } from './limits'
import type { Interface } from './limits'
import type { RepoName, Target } from './merge'
import { isSame } from './shared'

/** Runs one command of the list and answers how it ended. */
export type Run = (argv: readonly string[]) => Promise<ProcessRunResult>

/** The most pages of one list the mod reads, 100 rows each; a longer list is not known. */
const MAX_PAGES = 10

function firstLine(text: string): string {
  const line = text.split('\n').find(one => one.trim() !== '') ?? ''
  const plain = clean(line)
  return plain.length > 160 ? `${plain.slice(0, 159)}…` : plain
}

/**
 * Runs one read off the list. Whatever goes wrong comes back as a reason, never as an empty answer. Only GitHub's
 * request limit is thrown: it ends the whole reading, and the ones after it.
 */
async function ask(run: Run, name: ReadName, slots: Slots = {}): Promise<Known<string>> {
  let ran: ProcessRunResult
  try {
    ran = await run(argvFor(name, slots))
  } catch (error) {
    return unknown(`could not run ${READS[name][0]}: ${firstLine(error instanceof Error ? error.message : String(error))}`)
  }
  if (ran.exitCode !== 0) {
    const limit = READS[name][0] === 'gh' ? limitIn(ran.stderr) : null
    if (limit !== null) throw new Limit(limit, name.startsWith('pull') ? 'graphql' : 'core')
    return unknown(firstLine(ran.stderr) || `${READS[name][0]} ended with exit code ${ran.exitCode}`)
  }
  return ran.isStdoutTruncated ? unknown('the answer was cut short') : known(ran.stdout)
}

async function askJson<T>(run: Run, name: ReadName, slots: Slots, parse: (data: unknown) => Known<T>): Promise<Known<T>> {
  const answer = await ask(run, name, slots)
  if (!answer.known) return answer
  const data = parseJson(answer.value)
  return data.known ? parse(data.value) : data
}

/** Every row of a list, across its pages. A list that came back short of its own count is not known. */
async function askAll<T>(run: Run, name: ReadName, slots: Slots, parse: (data: unknown) => Known<Page<T>>): Promise<Known<T[]>> {
  const first = await askJson(run, name, { ...slots, page: '1' }, parse)
  if (!first.known) return first
  const pages = Math.ceil(first.value.total / 100)
  if (pages > MAX_PAGES) return unknown(`there are ${first.value.total} rows, more than this mod reads`)
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, index) => askJson(run, name, { ...slots, page: String(index + 2) }, parse)))
  const rows = [...first.value.rows]
  for (const one of rest) {
    if (!one.known) return one
    rows.push(...one.value.rows)
  }
  if (rows.length < first.value.total) return unknown(`only ${rows.length} of ${first.value.total} rows came back`)
  return known(rows)
}

function slotsOf(pull: Pull): Slots {
  const { host, owner, repo } = pull.ref
  return { host, owner, repo, sha: pull.head }
}

/** The workflow runs of the pull request's head. */
export function readRuns(run: Run, pull: Pull): Promise<Known<WorkflowRun[]>> {
  return askAll(run, 'runs', slotsOf(pull), data => parseRuns(data, pull.head))
}

/** The checks, statuses and workflow runs of one commit, each asked for by that commit's id. */
export async function readEvidence(run: Run, pull: Pull, summary: string): Promise<Evidence> {
  const slots = slotsOf(pull)
  const [checks, statuses, runs] = await Promise.all([
    askAll(run, 'checks', slots, data => parseChecks(data, pull.head)),
    askAll(run, 'statuses', slots, data => parseStatuses(data, pull.head)),
    readRuns(run, pull),
  ])
  const isBare = checks.known && statuses.known && runs.known && checks.value.length + statuses.value.length + runs.value.length === 0
  let lastRunHead: string | null = null
  if (isBare && pull.branch !== '') {
    const { host, owner, repo } = pull.ref
    const last = await askJson(run, 'lastRun', { host, owner, repo, branch: pull.branch }, data => known(parseLastRunHead(data)))
    lastRunHead = last.known ? last.value : null
  }
  return { pull, local: null, checks, statuses, runs, lastRunHead, summary, isSummary: false }
}

/** A pull request that is merged or closed has nothing left to read. */
export function unreadEvidence(pull: Pull): Evidence {
  const unread = unknown('not read: the pull request is no longer open')
  return { pull, local: null, checks: unread, statuses: unread, runs: unread, lastRunHead: null, summary: '', isSummary: false }
}

/** GitHub's short list as the evidence's jobs, each tied to its workflow run where that run was read already. */
export function checksOf(summary: Summary, runs: Known<WorkflowRun[]>): Check[] {
  return summary.rows.map(({ run, ...check }) => ({ ...check, suite: runs.known ? (runs.value.find(one => one.id === run)?.suite ?? null) : null }))
}

/** How many commits `ours` has that `theirs` lacks, and the other way round; null where git cannot say. */
export async function readDistance(run: Run, theirs: string, ours: string): Promise<{ ahead: number | null; behind: number | null }> {
  if (theirs === ours) return { ahead: 0, behind: 0 }
  const answer = await ask(run, 'distance', { theirs, ours })
  const match = answer.known ? /^(\d+)\s+(\d+)\s*$/.exec(answer.value) : null
  return match === null ? { ahead: null, behind: null } : { ahead: Number(match[2]), behind: Number(match[1]) }
}

/** The folder's own commit against the pull request's. */
export async function localOf(run: Run, pull: Pull, folder: Folder): Promise<Local> {
  return { head: folder.head, branch: folder.branch, ...(await readDistance(run, pull.head, folder.head)) }
}

type Answered = { kind: 'pull'; pull: Pull; summary: Summary } | { kind: 'no-pull'; branch: string } | { kind: 'no-remote' } | { kind: 'refused'; why: string }

function noPull(why: string, branch: string): Exclude<Answered, { kind: 'pull' }> {
  if (/no pull requests found/i.test(why)) return { kind: 'no-pull', branch }
  if (/no git remotes found|none of the git remotes configured/i.test(why)) return { kind: 'no-remote' }
  return { kind: 'refused', why }
}

/** The one question that is asked by the clock: the branch's pull request, with the short list of its checks. */
export async function readPull(run: Run, branch: string): Promise<Answered> {
  const answer = await askJson(run, 'pull', {}, parseLook)
  return answer.known ? { kind: 'pull', ...answer.value } : noPull(answer.why, branch)
}

/** What git says of the session's folder. None of it asks GitHub. */
export type Folder = {
  head: string
  branch: string
  /** What the folder last saw on the remotes for this branch: it changes when the branch is sent or fetched. */
  sent: string[]
  /** The remotes as git lists them. It may hold a password, so it is only compared, never drawn or stored. */
  remotes: string
  /** The repository `gh` would take, as far as the remotes tell; null when they do not. */
  place: RepoName | null
}

/** The repository in a remote's address, in lower case, as GitHub compares names. */
export function placeOf(address: string): RepoName | null {
  const match =
    /^(?:https?|ssh|git):\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(address) ?? /^(?:[^@/:]+@)?([^/:]+):([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(address)
  const [, host = '', owner = '', repo = ''] = [...(match ?? [])].map(part => part.toLowerCase())
  if (!isHost(host) || !isOwner(owner) || !isRepo(repo)) return null
  return { host: host === 'ssh.github.com' || host === 'www.github.com' ? 'github.com' : host, owner, repo }
}

/** The names `gh` prefers for a remote, first one first. */
const RANKS = ['upstream', 'github', 'origin']

/** The repository of the remote `gh` works on: the one set with `gh repo set-default`, else the first by name. */
export function placeIn(remotes: string): RepoName | null {
  const found = new Map<string, { url: string; resolved: string }>()
  for (const line of remotes.split('\n')) {
    const match = /^remote\.(.+)\.(url|gh-resolved) (.+)$/.exec(line.trim())
    if (match === null) continue
    const [, name = '', field, value = ''] = match
    const one = found.get(name) ?? { url: '', resolved: '' }
    if (field === 'url') one.url = one.url || value
    else one.resolved = value
    found.set(name, one)
  }
  const set = [...found.values()].find(one => one.resolved !== '')
  if (set !== undefined) {
    const base = placeOf(set.url)
    if (set.resolved === 'base' || base === null) return base
    return placeOf(`https://${set.resolved.split('/').length === 3 ? '' : `${base.host}/`}${set.resolved}`)
  }
  const rank = (name: string): number => (RANKS.includes(name) ? RANKS.indexOf(name) : RANKS.length)
  const first = [...found.entries()].sort(([a], [b]) => rank(a) - rank(b))[0]
  return first === undefined ? null : placeOf(first[1].url)
}

/** The folder, or the reading that says there is no branch here to ask about. */
export async function readFolder(run: Run): Promise<{ kind: 'folder'; folder: Folder } | { kind: 'reading'; reading: Reading }> {
  const no = (reading: Reading): { kind: 'reading'; reading: Reading } => ({ kind: 'reading', reading })
  const headAnswer = await ask(run, 'head')
  if (!headAnswer.known) return no(/not a git repository/i.test(headAnswer.why) ? { kind: 'no-repository' } : { kind: 'refused', why: headAnswer.why })
  const head = headAnswer.value.trim()
  if (!isSha(head)) return no({ kind: 'refused', why: 'git did not name a commit' })
  const branchAnswer = await ask(run, 'branch')
  if (!branchAnswer.known) return no({ kind: 'refused', why: branchAnswer.why })
  const branch = clean(branchAnswer.value)
  if (branch === '') return no({ kind: 'no-branch', head })
  const [sent, remotes] = await Promise.all([ask(run, 'sent', { branch }), ask(run, 'remotes')])
  const list = remotes.known ? remotes.value : ''
  const shas = sent.known ? sent.value.split('\n').filter(isSha) : []
  return { kind: 'folder', folder: { head, branch, sent: [...new Set(shas)].sort(), remotes: list, place: placeIn(list) } }
}

/**
 * The gate of the pull request a merge command names, read in full and live, merged or not. The folder is compared with
 * it when the pull request is of the folder's own repository and branch, however the command names it.
 */
export async function readTarget(run: Run, target: Target): Promise<Reading> {
  const { selector, repo } = target
  if (selector.kind === 'current') {
    const found = await readFolder(run)
    if (found.kind === 'reading') return found.reading
    const answer = await readPull(run, found.folder.branch)
    if (answer.kind !== 'pull') return answer
    const local = await localOf(run, answer.pull, found.folder)
    return { kind: 'pull', evidence: { ...(await readEvidence(run, answer.pull, answer.summary.text)), local } }
  }
  const slots: Slots = { ...repo }
  const [found, named] = await Promise.all([
    // Asked at once, since the merge itself can move the folder to another branch.
    readFolder(run),
    selector.kind === 'number'
      ? askJson(run, repo === null ? 'pullByNumber' : 'pullByNumberIn', { ...slots, number: String(selector.number) }, parseNamed)
      : askJson(run, repo === null ? 'pullByBranch' : 'pullByBranchIn', { ...slots, branch: selector.branch }, parseNamed),
  ])
  if (!named.known) return noPull(named.why, selector.kind === 'branch' ? selector.branch : '')
  const { pull, isFork } = named.value
  const folder = found.kind === 'folder' ? found.folder : null
  const isOwn = folder !== null && folder.place !== null && !isFork && folder.branch === pull.branch && isSame(pull.ref, folder.place)
  const local = isOwn ? await localOf(run, pull, folder) : null
  return { kind: 'pull', evidence: { ...(await readEvidence(run, pull, '')), local } }
}

/** When the limit starts again, asked once after a refusal; GitHub does not count this question against the limit. */
export async function readReset(run: Run, host: string, from: Interface, now: number): Promise<number | null> {
  try {
    const answer = await askJson(run, 'limits', { host }, data => known(parseReset(data, from, now)))
    return answer.known ? answer.value : null
  } catch {
    return null
  }
}
