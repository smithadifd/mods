import type { EngineInterface } from 'claude-code'

import type { Evidence, Known, Local, Pull, PullRef, Reading } from '../types'
import { READ_ENV, argvFor, isSha } from './commands'
import type { ReadName, Slots } from './commands'
import { clean, known, parseChecks, parseJson, parseLastRunHead, parsePull, parseRuns, parseStatuses, unknown } from './github'
import type { Page } from './github'
import type { Target } from './merge'

const TIMEOUT_MS = 30_000
/** The most pages of one list the mod reads, 100 rows each; a longer list is not known. */
const MAX_PAGES = 10

function firstLine(text: string): string {
  const line = text.split('\n').find(one => one.trim() !== '') ?? ''
  const plain = clean(line)
  return plain.length > 160 ? `${plain.slice(0, 159)}…` : plain
}

/** Runs one read off the list. Whatever goes wrong comes back as a reason, never as an empty answer. */
async function ask($: EngineInterface, name: ReadName, slots: Slots = {}): Promise<Known<string>> {
  try {
    const argv = argvFor(name, slots)
    const ran = await $.process.run(argv, { env: { ...READ_ENV }, timeoutMs: TIMEOUT_MS })
    if (ran.exitCode !== 0) return unknown(firstLine(ran.stderr) || `${argv[0]} ended with exit code ${ran.exitCode}`)
    if (ran.isStdoutTruncated) return unknown('the answer was cut short')
    return known(ran.stdout)
  } catch (error) {
    return unknown(`could not run ${name === 'head' || name === 'branch' || name === 'distance' ? 'git' : 'gh'}: ${firstLine(error instanceof Error ? error.message : String(error))}`)
  }
}

async function askJson<T>($: EngineInterface, name: ReadName, slots: Slots, parse: (data: unknown) => Known<T>): Promise<Known<T>> {
  const answer = await ask($, name, slots)
  if (!answer.known) return answer
  const data = parseJson(answer.value)
  return data.known ? parse(data.value) : data
}

/** Every row of a list, across its pages. A list that came back short of its own count is not known. */
async function askAll<T>($: EngineInterface, name: ReadName, slots: Slots, parse: (data: unknown) => Known<Page<T>>): Promise<Known<T[]>> {
  const first = await askJson($, name, { ...slots, page: '1' }, parse)
  if (!first.known) return first
  const pages = Math.ceil(first.value.total / 100)
  if (pages > MAX_PAGES) return unknown(`there are ${first.value.total} rows, more than this mod reads`)
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, index) => askJson($, name, { ...slots, page: String(index + 2) }, parse)))
  const rows = [...first.value.rows]
  for (const one of rest) {
    if (!one.known) return one
    rows.push(...one.value.rows)
  }
  if (rows.length < first.value.total) return unknown(`only ${rows.length} of ${first.value.total} rows came back`)
  return known(rows)
}

/** The checks, statuses and workflow runs of one commit, each asked for by that commit's id. */
async function readEvidence($: EngineInterface, pull: Pull, local: Local | null): Promise<Evidence> {
  const { host, owner, repo } = pull.ref
  const slots: Slots = { host, owner, repo, sha: pull.head }
  const [checks, statuses, runs] = await Promise.all([
    askAll($, 'checks', slots, data => parseChecks(data, pull.head)),
    askAll($, 'statuses', slots, data => parseStatuses(data, pull.head)),
    askAll($, 'runs', slots, data => parseRuns(data, pull.head)),
  ])
  const isBare = checks.known && statuses.known && runs.known && checks.value.length + statuses.value.length + runs.value.length === 0
  let lastRunHead: string | null = null
  if (isBare && pull.branch !== '') {
    const last = await askJson($, 'lastRun', { host, owner, repo, branch: pull.branch }, data => known(parseLastRunHead(data)))
    lastRunHead = last.known ? last.value : null
  }
  return { pull, local, checks, statuses, runs, lastRunHead }
}

/** How many commits the folder has that the pull request lacks, and the other way round. */
async function readDistance($: EngineInterface, theirs: string, ours: string): Promise<{ ahead: number | null; behind: number | null }> {
  if (theirs === ours) return { ahead: 0, behind: 0 }
  const answer = await ask($, 'distance', { theirs, ours })
  const match = answer.known ? /^(\d+)\s+(\d+)\s*$/.exec(answer.value) : null
  return match === null ? { ahead: null, behind: null } : { ahead: Number(match[2]), behind: Number(match[1]) }
}

function noPull(why: string, branch: string): Reading {
  if (/no pull requests found/i.test(why)) return { kind: 'no-pull', branch }
  if (/no git remotes found|none of the git remotes configured/i.test(why)) return { kind: 'no-remote' }
  return { kind: 'refused', why }
}

/**
 * The gate of the session folder's current branch. `isPast` reads a merged or closed pull request in full too, for the
 * row under a merge command, which may have landed by the time it is read.
 */
export async function readGate($: EngineInterface, isPast = false): Promise<Reading> {
  const headAnswer = await ask($, 'head')
  if (!headAnswer.known) return /not a git repository/i.test(headAnswer.why) ? { kind: 'no-repository' } : { kind: 'refused', why: headAnswer.why }
  const head = headAnswer.value.trim()
  if (!isSha(head)) return { kind: 'refused', why: 'git did not name a commit' }
  const branchAnswer = await ask($, 'branch')
  if (!branchAnswer.known) return { kind: 'refused', why: branchAnswer.why }
  const branch = clean(branchAnswer.value)
  if (branch === '') return { kind: 'no-branch', head }
  const pull = await askJson($, 'pull', {}, parsePull)
  if (!pull.known) return noPull(pull.why, branch)
  if (pull.value.state !== 'open' && !isPast) {
    const unread = unknown('not read: the pull request is no longer open')
    return { kind: 'pull', evidence: { pull: pull.value, local: null, checks: unread, statuses: unread, runs: unread, lastRunHead: null } }
  }
  const distance = await readDistance($, pull.value.head, head)
  return { kind: 'pull', evidence: await readEvidence($, pull.value, { head, branch, ...distance }) }
}

/** The gate of the pull request a merge command names. */
export async function readTarget($: EngineInterface, target: Target): Promise<Reading> {
  const { selector, repo } = target
  if (selector.kind === 'current') return readGate($, true)
  const place: Partial<PullRef> = repo ?? {}
  const slots: Slots = { host: place.host, owner: place.owner, repo: place.repo }
  const pull =
    selector.kind === 'number'
      ? await askJson($, repo === null ? 'pullByNumber' : 'pullByNumberIn', { ...slots, number: String(selector.number) }, parsePull)
      : await askJson($, repo === null ? 'pullByBranch' : 'pullByBranchIn', { ...slots, branch: selector.branch }, parsePull)
  if (!pull.known) return noPull(pull.why, selector.kind === 'branch' ? selector.branch : '')
  return { kind: 'pull', evidence: await readEvidence($, pull.value, null) }
}
