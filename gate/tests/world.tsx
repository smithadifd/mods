import { mock } from 'claude-code/testing'
import type { MockClock, TestBody } from 'claude-code/testing'

import type { Evidence, Pull } from '../types'
import { known } from '../hooks/github'
import type { Options } from '../hooks/options'

/** Three made-up commits: the head, one before it, and one that exists only in the folder. */
export const HEAD = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d'
export const OLD = '9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c'
export const MINE = '5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f5c4d3e2f'

/** The moment every test starts at. */
export const NOW = Date.parse('2026-01-10T12:00:00Z')

export type Answer = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean; isStderrTruncated: boolean }

export function out(stdout: string): Answer {
  return { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
}

export function json(data: unknown): Answer {
  return out(JSON.stringify(data))
}

export function failed(stderr: string, exitCode = 1): Answer {
  return { exitCode, stdout: '', stderr, isStdoutTruncated: false, isStderrTruncated: false }
}

type Row = Record<string, unknown>

export function review(by: string, state: string, head: string | null, at: string): Row {
  return { author: { login: by }, state, submittedAt: at, commit: head === null ? null : { oid: head }, body: '' }
}

/** What `gh pr view --json` prints. */
export function pullJson(over: Row = {}): Row {
  return {
    author: { login: 'alice' },
    baseRefName: 'main',
    headRefName: 'feature/retry',
    headRefOid: HEAD,
    isDraft: false,
    mergeStateStatus: 'CLEAN',
    number: 7,
    reviews: [review('bob', 'APPROVED', HEAD, '2026-01-10T11:00:00Z')],
    state: 'OPEN',
    title: 'Retry a failed upload',
    url: 'https://github.com/octo/demo/pull/7',
    ...over,
  }
}

/** One row of the check-runs answer. */
export function checkJson(name: string, conclusion: string | null, over: Row = {}): Row {
  return {
    id: 100,
    name,
    head_sha: HEAD,
    status: conclusion === null ? 'in_progress' : 'completed',
    conclusion,
    started_at: '2026-01-10T11:30:00Z',
    completed_at: conclusion === null ? null : '2026-01-10T11:31:12Z',
    app: { slug: 'github-actions' },
    check_suite: { id: 50 },
    ...over,
  }
}

/** One row of the workflow-runs answer. */
export function runJson(over: Row = {}): Row {
  return { id: 900, name: 'ci', head_sha: HEAD, check_suite_id: 50, workflow_id: 3, event: 'pull_request', status: 'completed', conclusion: 'success', ...over }
}

export function checksJson(rows: Row[], total = rows.length): Row {
  return { total_count: total, check_runs: rows }
}

export function runsJson(rows: Row[], total = rows.length): Row {
  return { total_count: total, workflow_runs: rows }
}

/** What git and GitHub answer in a test; a part left out is the good answer. */
export type World = {
  head: Answer
  branch: Answer
  distance: Answer
  pull: Answer
  checks: Answer
  statuses: Answer
  runs: Answer
  lastRun: Answer
}

export function world(over: Partial<World> = {}): World {
  return {
    head: out(`${HEAD}\n`),
    branch: out('feature/retry\n'),
    distance: out('0\t0\n'),
    pull: json(pullJson()),
    checks: json(checksJson([checkJson('build', 'success'), checkJson('test', 'success')])),
    statuses: json({ sha: HEAD, state: 'success', total_count: 0, statuses: [] }),
    runs: json(runsJson([runJson()])),
    lastRun: json(runsJson([])),
    ...over,
  }
}

/** Which part of the world a command asks. An argv no read builds is answered with a failure, which no test wants. */
export function partOf(argv: readonly string[]): keyof World | null {
  const [bin, verb, noun] = argv
  if (bin === 'git') {
    if (verb === 'rev-parse') return 'head'
    if (verb === 'branch') return 'branch'
    return verb === 'rev-list' ? 'distance' : null
  }
  if (bin !== 'gh') return null
  if (verb === 'pr') return noun === 'view' ? 'pull' : null
  const address = argv[argv.length - 1] ?? ''
  if (address.includes('/check-runs?')) return 'checks'
  if (address.includes('/status?')) return 'statuses'
  if (address.includes('/actions/runs?head_sha=')) return 'runs'
  return address.includes('/actions/runs?branch=') ? 'lastRun' : null
}

export type On = Parameters<TestBody>[1]
/** `first` is asked before `world`, for a test whose answer depends on the command or comes late. */
export type Engine = { clock: MockClock; seen: string[][]; copies: string[]; toasts: string[]; world: World; first?: (argv: readonly string[]) => Promise<Answer | undefined> }

/** What stands beneath the mod: a clock, a command list, a pane, a session, and a git and gh that answer from `world`. */
export function engine(on: On, answers: World): Engine {
  const clock = mock.clock(on, { now: NOW })
  const made: Engine = { clock, seen: [], copies: [], toasts: [], world: answers }
  on('command.register', () => ({ value: { command: 'gate' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.copy', (_, e) => {
    made.copies.push(e.text)
    return { value: { isCopied: true } }
  })
  on('ui.toast', (_, e) => {
    made.toasts.push(String(e.text))
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{e.props.modes.join(' & ')}</Text>
  })
  on('process.run', async (_, e) => {
    made.seen.push([...e.argv])
    const own = await made.first?.(e.argv)
    if (own !== undefined) return { value: own }
    const part = partOf(e.argv)
    return { value: part === null ? failed(`no such read: ${e.argv.join(' ')}`) : made.world[part] }
  })
  return made
}

export const START = { cwd: '/work/demo', surface: 'terminal', isInteractive: true } as const

/** `/gate`, as the person types it. */
export const COMMAND = { command: 'gate', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } } as const

export const PANE = {
  plugin: 'gate',
  component: 'Pane',
  requestId: 'gate',
  props: { title: 'Gate', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

export const FOOTER = { plugin: 'gate', component: 'SessionMode', props: { modes: ['focus'] } } as const

export const BAND = {
  plugin: 'gate',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

export const NO_OPTIONS: Options = { jobs: [], families: [], problems: [], refreshMs: 120_000 }

/** Evidence as the parsers would leave it, for the tests of the judgment alone. */
export function evidence(over: Partial<Evidence> = {}, pull: Partial<Pull> = {}): Evidence {
  return {
    pull: {
      ref: { host: 'github.com', owner: 'octo', repo: 'demo', number: 7 },
      title: 'Retry a failed upload',
      url: 'https://github.com/octo/demo/pull/7',
      state: 'open',
      isDraft: false,
      head: HEAD,
      branch: 'feature/retry',
      base: 'main',
      author: 'alice',
      mergeState: 'CLEAN',
      reviews: known([{ by: 'bob', state: 'approved', at: '2026-01-10T11:00:00Z', head: HEAD }]),
      ...pull,
    },
    local: { head: HEAD, branch: 'feature/retry', ahead: 0, behind: 0 },
    checks: known([{ name: 'build', app: 'github-actions', suite: 50, status: 'completed', conclusion: 'success', startedAt: '', completedAt: '' }]),
    statuses: known([]),
    runs: known([{ id: 900, suite: 50, workflow: 3, name: 'ci', event: 'pull_request', status: 'completed', conclusion: 'success' }]),
    lastRunHead: null,
    ...over,
  }
}
