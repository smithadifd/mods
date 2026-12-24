/**
 * Every command the mod can run. Each is written out whole; only the words in braces vary, and each of those is
 * checked against its own pattern before it is put in. There is no other way in this mod to build a command, so a
 * command that writes cannot be built: tests/commands.test.ts pins the list and tries.
 */
const PULL_FIELDS = 'author,baseRefName,headRefName,headRefOid,isDraft,mergeStateStatus,number,reviews,state,title,url'
/** For a pull request asked for by name, where a branch of the same name can be a fork's. */
const NAMED_FIELDS = `${PULL_FIELDS},isCrossRepository`
const API = ['gh', 'api', '--method', 'GET', '--hostname', '{host}'] as const

export const READS = {
  head: ['git', 'rev-parse', '--verify', 'HEAD^{commit}'],
  branch: ['git', 'branch', '--show-current'],
  distance: ['git', 'rev-list', '--left-right', '--count', '{theirs}...{ours}', '--'],
  sent: ['git', 'for-each-ref', '--format=%(objectname)', 'refs/remotes/*/{branch}'],
  remotes: ['git', 'config', '--get-regexp', '^remote[.].*[.](url|gh-resolved)$'],
  pull: ['gh', 'pr', 'view', '--json', `${PULL_FIELDS},statusCheckRollup`],
  pullByNumber: ['gh', 'pr', 'view', '{number}', '--json', NAMED_FIELDS],
  pullByBranch: ['gh', 'pr', 'view', '{branch}', '--json', NAMED_FIELDS],
  pullByNumberIn: ['gh', 'pr', 'view', '{number}', '--repo', '{host}/{owner}/{repo}', '--json', NAMED_FIELDS],
  pullByBranchIn: ['gh', 'pr', 'view', '{branch}', '--repo', '{host}/{owner}/{repo}', '--json', NAMED_FIELDS],
  checks: [...API, 'repos/{owner}/{repo}/commits/{sha}/check-runs?filter=latest&per_page=100&page={page}'],
  statuses: [...API, 'repos/{owner}/{repo}/commits/{sha}/status?per_page=100&page={page}'],
  runs: [...API, 'repos/{owner}/{repo}/actions/runs?head_sha={sha}&per_page=100&page={page}'],
  lastRun: [...API, 'repos/{owner}/{repo}/actions/runs?branch={branch}&per_page=1'],
  limits: [...API, 'rate_limit'],
} as const satisfies Record<string, readonly string[]>

export type ReadName = keyof typeof READS

export type Slots = {
  host?: string
  owner?: string
  repo?: string
  branch?: string
  number?: string
  sha?: string
  theirs?: string
  ours?: string
  page?: string
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** A full commit id, as git and GitHub write one. */
export function isSha(text: string): boolean {
  return SHA.test(text)
}

/** A branch name git would take, less any that a command could read as a flag. */
export function isBranch(text: string): boolean {
  if (text === '' || text.length > 255 || text === '@') return false
  // Control characters, the space, and the characters git itself refuses in a ref name.
  if (/[\u0000-\u0020\u007f-\u009f~^:?*[\\]/.test(text)) return false
  if (text.startsWith('-') || text.startsWith('/') || text.endsWith('/') || text.endsWith('.')) return false
  if (text.includes('..') || text.includes('@{') || text.includes('//') || /[{}]/.test(text)) return false
  return text.split('/').every(part => !part.startsWith('.') && !part.endsWith('.lock'))
}

export function isOwner(text: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(text)
}

export function isRepo(text: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(text) && text !== '.' && text !== '..' && !text.startsWith('-')
}

export function isHost(text: string): boolean {
  return text.length <= 253 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(text)
}

const CHECKS: Record<keyof Slots, (text: string) => boolean> = {
  host: isHost,
  owner: isOwner,
  repo: isRepo,
  branch: isBranch,
  number: text => /^[1-9][0-9]{0,9}$/.test(text),
  sha: isSha,
  theirs: isSha,
  ours: isSha,
  page: text => /^(?:[1-9]|10)$/.test(text),
}

/** The argument vector of one read. A name off the list, a missing value or one of the wrong form is refused here. */
export function argvFor(name: ReadName, slots: Slots = {}): string[] {
  if (!Object.hasOwn(READS, name)) throw new Error(`${String(name)} is not a read this mod knows`)
  return READS[name].map((word: string) =>
    word.replace(/\{(\w+)\}/g, (whole, slot: string) => {
      if (!Object.hasOwn(CHECKS, slot)) return whole
      const key = slot as keyof Slots
      const value = slots[key]
      if (typeof value !== 'string' || !CHECKS[key](value)) throw new Error(`the ${slot} is not one this mod will put in a command`)
      // An address is built from the same checked values; a branch's slash or ampersand is spelled out there.
      return word.startsWith('repos/') ? encodeURIComponent(value) : value
    }),
  )
}

/**
 * Set over the session's environment for every read: no prompt, no color codes in the answer, no fetch or lock taken
 * on the side, and git's messages in the one language the mod reads.
 */
export const READ_ENV: Readonly<Record<string, string>> = {
  LC_ALL: 'C',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_NO_LAZY_FETCH: '1',
  GIT_TERMINAL_PROMPT: '0',
  GH_PROMPT_DISABLED: '1',
  GH_NO_UPDATE_NOTIFIER: '1',
  GH_FORCE_TTY: '',
  GH_DEBUG: '',
  NO_COLOR: '1',
  CLICOLOR_FORCE: '0',
}
