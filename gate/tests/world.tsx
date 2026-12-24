import { mock } from 'claude-code/testing'
import type { MockClock, TestBody } from 'claude-code/testing'

import type { Evidence, Pull, Stamped } from '../types'
import { known } from '../hooks/github'
import type { Options } from '../hooks/options'
import { LOCAL_MS, watchOf } from '../hooks/watch'
import type { Host, Watch } from '../hooks/watch'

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

/** One entry of the short list of checks inside `gh pr view --json`. */
export function rollJson(name: string, conclusion: string, over: Row = {}): Row {
  return {
    __typename: 'CheckRun',
    name,
    workflowName: 'ci',
    status: conclusion === '' ? 'IN_PROGRESS' : 'COMPLETED',
    conclusion,
    startedAt: '2026-01-10T11:30:00Z',
    completedAt: conclusion === '' ? '0001-01-01T00:00:00Z' : '2026-01-10T11:31:12Z',
    detailsUrl: 'https://github.com/octo/demo/actions/runs/900/job/100',
    ...over,
  }
}

/** What `gh pr view --json` prints. */
export function pullJson(over: Row = {}): Row {
  return {
    author: { login: 'alice' },
    baseRefName: 'main',
    headRefName: 'feature/retry',
    headRefOid: HEAD,
    isCrossRepository: false,
    isDraft: false,
    mergeStateStatus: 'CLEAN',
    number: 7,
    reviews: [review('bob', 'APPROVED', HEAD, '2026-01-10T11:00:00Z')],
    state: 'OPEN',
    statusCheckRollup: [rollJson('build', 'SUCCESS'), rollJson('test', 'SUCCESS')],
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
  sent: Answer
  remotes: Answer
  pull: Answer
  checks: Answer
  statuses: Answer
  runs: Answer
  lastRun: Answer
  limits: Answer
}

export function world(over: Partial<World> = {}): World {
  return {
    head: out(`${HEAD}\n`),
    branch: out('feature/retry\n'),
    distance: out('0\t0\n'),
    sent: out(`${HEAD}\n`),
    remotes: out('remote.origin.url https://github.com/octo/demo.git\n'),
    pull: json(pullJson()),
    checks: json(checksJson([checkJson('build', 'success'), checkJson('test', 'success')])),
    statuses: json({ sha: HEAD, state: 'success', total_count: 0, statuses: [] }),
    runs: json(runsJson([runJson()])),
    lastRun: json(runsJson([])),
    limits: failed('gh: Not Found (HTTP 404)'),
    ...over,
  }
}

/** Which part of the world a command asks. An argv no read builds is answered with a failure, which no test wants. */
export function partOf(argv: readonly string[]): keyof World | null {
  const [bin, verb, noun] = argv
  if (bin === 'git') {
    if (verb === 'rev-parse') return 'head'
    if (verb === 'branch') return 'branch'
    if (verb === 'for-each-ref') return 'sent'
    if (verb === 'config') return 'remotes'
    return verb === 'rev-list' ? 'distance' : null
  }
  if (bin !== 'gh') return null
  if (verb === 'pr') return noun === 'view' ? 'pull' : null
  const address = argv[argv.length - 1] ?? ''
  if (address === 'rate_limit') return 'limits'
  if (address.includes('/check-runs?')) return 'checks'
  if (address.includes('/status?')) return 'statuses'
  if (address.includes('/actions/runs?head_sha=')) return 'runs'
  return address.includes('/actions/runs?branch=') ? 'lastRun' : null
}

export type On = Parameters<TestBody>[1]
/** `first` is asked before `world`, for a test whose answer depends on the command or comes late. */
export type Engine = {
  clock: MockClock
  seen: string[][]
  copies: string[]
  toasts: string[]
  world: World
  store: Map<string, { value: unknown; version: number }>
  isStoreBroken: boolean
  first?: (argv: readonly string[]) => Promise<Answer | undefined>
}

/** How many times GitHub was asked: every command that runs `gh`. */
export function asks(made: Engine): number {
  return made.seen.filter(argv => argv[0] === 'gh').length
}

/** Which parts of GitHub's answer were asked for, in order. */
export function asked(made: Engine): (keyof World | null)[] {
  return made.seen.filter(argv => argv[0] === 'gh').map(partOf)
}

async function answer(made: Engine, argv: readonly string[]): Promise<Answer> {
  made.seen.push([...argv])
  const own = await made.first?.(argv)
  if (own !== undefined) return own
  const part = partOf(argv)
  return part === null ? failed(`no such read: ${argv.join(' ')}`) : made.world[part]
}

// Every write of the store gets a version of its own.
let versions = 0

function storeOf(made: Engine): Host['store'] {
  const open = (): Engine['store'] => {
    if (made.isStoreBroken) throw new Error('the store cannot be locked')
    return made.store
  }
  return {
    peek: async key => open().get(key)?.value,
    load: async key => open().get(key) ?? { value: undefined, version: 0 },
    save: async (key, value, version) => {
      if ((open().get(key)?.version ?? 0) !== version) return null
      versions += 1
      made.store.set(key, { value: JSON.parse(JSON.stringify(value)), version: versions })
      return versions
    },
    drop: async (key, version) => {
      if (open().get(key)?.version === version) made.store.delete(key)
    },
    keys: async () => [...open().keys()],
  }
}

/** A second or third session on the same machine: its own watch, over the same store, clock, git and GitHub. */
export function another(made: Engine, options: Options, git: Partial<World> = {}): { watch: Watch; host: Host; read: () => Stamped | null; start: () => void } {
  let read: Stamped | null = null
  const host: Host = {
    now: async () => made.clock.now(),
    after: (ms, fn) => void made.clock.sleep(ms).then(fn),
    run: async argv => {
      const part = partOf(argv)
      return (argv[0] === 'git' && part !== null ? git[part] : undefined) ?? (await answer(made, argv))
    },
    store: storeOf(made),
    show: async last => void (read = last),
    busy: async () => undefined,
  }
  const watch = watchOf(options)
  const start = (): void => {
    void watch.look(host, 'look')
    const again = (): void =>
      void made.clock.sleep(LOCAL_MS).then(() => {
        void watch.look(host, 'look')
        again()
      })
    again()
  }
  return { watch, host, read: () => read, start }
}

/** What stands beneath the mod: a clock, a command list, a pane, a session, and a git and gh that answer from `world`. */
export function engine(on: On, answers: World): Engine {
  const clock = mock.clock(on, { now: NOW })
  const made: Engine = { clock, seen: [], copies: [], toasts: [], world: answers, store: new Map(), isStoreBroken: false }
  const store = storeOf(made)
  on('store.get', async (_, e) => (e.isVersioned === true ? await store.load(e.key) : { value: await store.peek(e.key) }))
  on('store.set', async (_, e) => {
    const stands = made.store.get(e.key)?.version ?? 0
    const version = await store.save(e.key, e.value, e.ifVersion ?? stands)
    return { value: { isSet: version !== null, version: version ?? stands } }
  })
  on('store.delete', async (_, e) => {
    const stands = made.store.get(e.key)?.version ?? 0
    await store.drop(e.key, e.ifVersion ?? stands)
    return { value: { isDeleted: !made.store.has(e.key), version: made.store.get(e.key)?.version ?? 0 } }
  })
  on('store.keys', async () => ({ value: await store.keys() }))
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
  on('process.run', async (_, e) => ({ value: await answer(made, e.argv) }))
  return made
}

/** The model's row that holds one Bash call. */
export function sent(id: string, command: string, agentId?: string) {
  return {
    message: { type: 'assistant' as const, role: 'assistant' as const, content: [{ type: 'tool_use' as const, id, name: 'Bash', input: { command } }] },
    door: 'response' as const,
    origin: { kind: 'model' as const, model: 'a-model' },
    uuid: `row-${id}`,
    ...(agentId === undefined ? {} : { agentId }),
  }
}

/** The row a Bash call is drawn in. */
export function row(id: string, command: string, isRunning = false) {
  return {
    plugin: 'gate',
    component: 'ToolUse',
    requestId: id,
    props: { tool_use_id: id, tool: 'Bash', input: { command }, isRunning, isErrored: false, isInterrupted: false },
  } as const
}

export const TURN = { answer: 'done', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as const

/** Every text in a drawn tree, one line to a row, for a test that asks what is said and not where. */
export function said(node: unknown): string {
  if (typeof node === 'string') return node
  if (typeof node !== 'object' || node === null) return ''
  const { type, props, children } = node as { type?: string; props?: { label?: string; flexDirection?: string }; children?: unknown[] }
  const inner = (children ?? []).map(said).join(type !== 'Box' ? '' : props?.flexDirection === 'column' ? '\n' : ' ')
  return inner === '' ? (props?.label ?? '') : inner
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

export const NO_OPTIONS: Options = { jobs: [], families: [], problems: [], slowMs: 900_000, runningMs: 120_000 }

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
    summary: '',
    isSummary: false,
    ...over,
  }
}
