import { mock } from 'claude-code/testing'
import type { Engine, MockClock, TestBody } from 'claude-code/testing'

import type { Trail } from '../types'

type On = Parameters<TestBody>[1]

/** Words that stand for what the mod must never take from a row. */
export const MARKS = ['MARK-TEXT', 'MARK-RESULT', 'MARK-COMMAND', 'MARK-ARGUMENT'] as const

export type Use = Record<string, unknown>

/** One call as the engine lists it, with a mark in every part the mod must leave alone. */
export function use(tool: string, input: Record<string, unknown> = {}, more: Use = {}): Use {
  return { tool_use_id: `use-${tool}`, tool, input: { ...input, extra: 'MARK-ARGUMENT' }, result: { content: 'MARK-RESULT' }, text: 'MARK-RESULT', ...more }
}

export const readOf = (path: string, more: Use = {}): Use => use('Read', { file_path: path }, more)
export const editOf = (path: string, more: Use = {}): Use => use('Edit', { file_path: path, old_string: 'MARK-ARGUMENT', new_string: 'MARK-ARGUMENT' }, more)
export const shellOf = (): Use => use('Bash', { command: 'cat /work/app/secret-plan.md # MARK-COMMAND', description: 'MARK-COMMAND' })

export function row(...uses: Use[]): Record<string, unknown> {
  return { role: 'assistant', text: 'MARK-TEXT', toolUses: uses }
}

export const said = { role: 'user', text: 'MARK-TEXT', toolUses: [], toolResults: [{ tool_use_id: 'use-Read', text: 'MARK-RESULT' }] }

/** A session over `/work`: `/work/app` is a repository, `/work/app-copy` a second working copy of it, `/lib/kit` a repository elsewhere. */
export const ROWS = [
  said,
  row(readOf('/work/app/src/server.ts'), readOf('/work/app/src/routes.ts')),
  row(editOf('/work/app/src/server.ts'), shellOf(), shellOf()),
  row(readOf('/work/docs/guide/start.md'), readOf('/work/notes.txt'), use('Grep', { pattern: 'MARK-ARGUMENT', path: '/work/app' })),
  row(readOf('/lib/kit/index.ts'), readOf('/srv/data/table.csv'), use('WebFetch', { url: 'https://example.com/MARK-ARGUMENT' })),
]

export const BREAKDOWN = {
  categories: [
    { id: 'system_prompt', name: 'System prompt', tokens: 3200, color: 'promptBorder', isDeferred: false, kind: 'used' },
    { id: 'memory_files', name: 'Memory files', tokens: 5400, color: 'claude', isDeferred: false, kind: 'used' },
    { id: 'skills', name: 'Skills', tokens: 900, color: 'warning', isDeferred: false, kind: 'used' },
    { id: 'custom_agents', name: 'Custom agents', tokens: 0, color: 'warning', isDeferred: false, kind: 'used' },
    { id: 'messages', name: 'Messages', tokens: 41000, color: 'text', isDeferred: false, kind: 'used' },
    { id: 'mcp_tools_deferred', name: 'MCP tools (deferred)', tokens: 7000, color: 'inactive', isDeferred: true, kind: 'deferred' },
    { id: 'free_space', name: 'Free space', tokens: 149500, color: 'inactive', isDeferred: false, kind: 'free' },
  ],
  totalTokens: 50500,
  maxTokens: 200000,
  rawMaxTokens: 200000,
  autocompactSource: 'auto',
  percentage: 25,
  gridRows: [],
  model: 'example-model',
  memoryFiles: [
    { path: '/shared/rules/CLAUDE.md', type: 'User', tokens: 1200 },
    { path: '/work/app/CLAUDE.md', type: 'Project', tokens: 4200 },
  ],
  mcpTools: [
    { name: 'mcp__tracker__find', serverName: 'tracker', tokens: 800, isLoaded: true },
    { name: 'mcp__tracker__add', serverName: 'tracker', tokens: 700, isLoaded: false },
    { name: 'mcp__mail__send', serverName: 'mail', tokens: 600, isLoaded: false },
  ],
  agents: [{ agentType: 'reviewer', source: 'projectSettings', tokens: 150 }],
  skills: {
    totalSkills: 3,
    includedSkills: 2,
    tokens: 900,
    skillFrontmatter: [
      { name: 'draw-chart', source: 'plugin', pluginName: 'charts', tokens: 500 },
      { name: 'release', source: 'userSettings', tokens: 400 },
    ],
  },
  autoCompactThreshold: 167000,
  isAutoCompactEnabled: true,
  apiUsage: null,
  messageBreakdown: {
    toolCallTokens: 2000,
    toolResultTokens: 28000,
    attachmentTokens: 1000,
    assistantMessageTokens: 6000,
    userMessageTokens: 3000,
    redirectedContextTokens: 0,
    unattributedTokens: 0,
    toolCallsByType: [
      { name: 'Read', callTokens: 500, resultTokens: 19500 },
      { name: 'Bash', callTokens: 1500, resultTokens: 8500 },
    ],
    attachmentsByType: [],
  },
  isPersistedOffBox: false as boolean | undefined,
}

/** What the engine answers in a test; a test changes a field to change the session under the mod. */
export type World = {
  session: string
  rows: unknown
  /** The rows of the call that names no session, when the one that does is refused. */
  newest: unknown
  agents: Record<string, unknown>
  running: string[]
  breakdown: Record<string, unknown> | undefined
  isUsageRefused: boolean
  isIdRefused: boolean
  /** While set, the breakdown waits for it. */
  hold: Promise<void> | null
  isDetectRefused: boolean
  /** Every way `$.session.messages` and `$.session.usage` were called. */
  asked: unknown[]
  detected: string[]
  /** The trail as the mod last wrote it to the session's state. */
  trail: Trail | null
}

const COPIES: readonly { root: string; mainRoot: string }[] = [
  { root: '/work/app', mainRoot: '/work/app' },
  { root: '/work/app-copy', mainRoot: '/work/app' },
  { root: '/lib/kit', mainRoot: '/lib/kit' },
]

export function world(on: On, more: Partial<World> = {}): { world: World; clock: MockClock } {
  const is: World = { session: 'session-a', rows: ROWS, newest: [], agents: {}, running: [], breakdown: BREAKDOWN, isUsageRefused: false, isIdRefused: false, hold: null, isDetectRefused: false, asked: [], detected: [], trail: null, ...more }
  const clock = mock.clock(on)
  const answer = (value: unknown): never => ({ value }) as never
  on('command.register', () => answer({ command: 'trail' }))
  on('ui.open', () => answer({ isPlaced: true }))
  on('ui.close', () => answer({}))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.id', () => {
    if (is.isIdRefused) throw new Error('refused')
    return answer(is.session)
  })
  on('session.root', () => answer('/work'))
  on('session.messages', (_, e) => {
    is.asked.push({ ...e })
    if (e.agentId !== undefined) return answer(is.agents[e.agentId] ?? { deny: `no agent ${e.agentId}` })
    if (e.id !== undefined) return answer(e.id === is.session ? is.rows : { deny: `no session ${e.id}` })
    return answer(is.newest)
  })
  on('session.usage', async (_, e) => {
    is.asked.push({ ...e })
    if (is.hold !== null) await is.hold
    if (is.isUsageRefused) throw new Error('refused in session-a')
    return answer({ startedAt: 0, context: { window: 200000, breakdown: is.breakdown }, rateLimits: {} })
  })
  on('agent.list', () => answer(is.running.map(id => ({ id, taskStatus: 'running', description: 'MARK-TEXT', label: 'MARK-TEXT' }))))
  on('state.set', { plugin: 'trail', key: 'trail' } as never, async (_, e, next) => {
    const set = await next(e)
    is.trail = (JSON.parse(JSON.stringify(e)) as { value: { value: Trail } }).value.value
    return set
  })
  // The engine's footer: the labels as it joins them.
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{e.props.modes.join(' & ')}</Text>
  })
  on('vcs.detect', (_, e) => {
    is.detected.push(e.path)
    if (is.isDetectRefused) throw new Error('refused')
    const copy = COPIES.find(one => e.path === one.root || e.path.startsWith(`${one.root}/`))
    return (copy === undefined ? null : { vcs: 'git', ...copy, revision: null, branch: null, defaultBranch: null, remote: null }) as never
  })
  return { world: is, clock }
}

export const TURN = { answer: 'MARK-TEXT', durationMs: 5, isAborted: false, turnId: 'turn-1', reason: 'answer' as const }

export async function endTurn($: Engine, clock: MockClock): Promise<void> {
  await $.turn.complete(TURN)
  await clock.settle()
}

export async function openPane($: Engine, clock: MockClock): Promise<void> {
  await $.command.run({ command: 'trail', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  await clock.settle()
}

export const PANE = {
  plugin: 'trail',
  component: 'Pane',
  requestId: 'trail',
  props: { title: 'Trail', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

export const FOOTER = { plugin: 'trail', component: 'SessionMode', requestId: 'mode' } as const

export const SURFACES = ['terminal', 'desktop'] as const
