/** A named group of reviewers, by login, each spelled as `loginKey` spells it. */
export type Family = { label: string; members: string[] }

export type Options = {
  /** The jobs that gate, by exact name; empty means every job on the head. */
  jobs: string[]
  families: Family[]
  /** Entries of the options that could not be read. While there is one, nothing is called ready. */
  problems: string[]
  /** How often to read, in milliseconds; 0 is never by the clock. */
  refreshMs: number
}

const LEAST_SECONDS = 15
const DEFAULT_SECONDS = 120

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function entries(value: unknown): string[] {
  const parts = text(value)
    .split(/[;\n]/)
    .map(one => one.trim())
    .filter(one => one !== '')
  return [...new Set(parts)]
}

/** One spelling for a login: GitHub ignores its case, and names an app `x` in one answer and `x[bot]` in another. */
export function loginKey(login: string): string {
  return login.trim().replace(/^@/, '').replace(/\[bot\]$/i, '').toLowerCase()
}

export function optionsFrom(options: Record<string, unknown>): Options {
  const families: Family[] = []
  const problems: string[] = []
  for (const entry of entries(options.reviewFamilies)) {
    const at = entry.indexOf('=')
    const label = at === -1 ? '' : entry.slice(0, at).trim()
    const members = (at === -1 ? '' : entry.slice(at + 1)).split(/[+,]/).map(loginKey)
    const isRead = label !== '' && members.every(one => /^[a-z0-9][a-z0-9_-]*$/.test(one)) && !families.some(one => one.label === label)
    if (isRead) families.push({ label, members })
    else problems.push(`the Review families option has an entry that cannot be read: ${entry.slice(0, 60)}`)
  }
  const asked = options.refreshSeconds === undefined ? DEFAULT_SECONDS : Number(options.refreshSeconds)
  const seconds = Number.isFinite(asked) ? asked : DEFAULT_SECONDS
  return {
    jobs: entries(options.jobs),
    families,
    problems,
    refreshMs: seconds <= 0 ? 0 : Math.max(LEAST_SECONDS, seconds) * 1000,
  }
}
