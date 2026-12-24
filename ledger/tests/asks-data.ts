// A made-up ledger, clock and shared store for the tests of the open asks. The rows are written by hand in the shapes
// `ledger questions` and `ledger events` answer in; none is taken from a real ledger. The store is in memory, one per
// test, and its keys are digests of the made-up paths below, so no test touches the store of a real session.
import { mock } from 'claude-code/testing'
import type { Engine, MockClock, TestBody } from 'claude-code/testing'

import { keyFor } from '../hooks/asks'
import { READ_VERBS } from '../hooks/cli'

export const NOW = Date.parse('2030-01-15T12:00:00.000Z')
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const SURFACES = ['terminal', 'desktop'] as const

type On = Parameters<TestBody>[1]
export type Ran = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean; isStderrTruncated: boolean }
type Row = Record<string, unknown>

export function ok(data: unknown): Ran {
  return { exitCode: 0, stdout: JSON.stringify({ ok: true, data, error: null }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
}

export function refused(code: string, message: string): Ran {
  return { exitCode: 1, stdout: JSON.stringify({ ok: false, data: null, error: { code, message } }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
}

/** What an older ledger says to `questions`. */
export const NO_SUCH_VERB = refused('usage', "argument verb: invalid choice: 'questions' (choose from 'doctor', 'query', 'ready', 'decisions')")
export const LOCKED = refused('refused', 'database is locked')

/** One row of `questions`: the ask `id` on `item`, recorded at `at`. */
export function ask(id: number, item: string, at: number, over: Row = {}): Row {
  return {
    item_id: item,
    asked_event_id: id,
    question: `Which paint for the ${item}?`,
    recommendation: 'A',
    default: 'A',
    recorded_at: new Date(at).toISOString(),
    type: 'ticket',
    title: `Paint the ${item}`,
    status: 'open',
    ...over,
  }
}

/** A list as long as the ledger ever gives, its newest rows cut off. */
export function manyAsks(count: number, at: number): Row[] {
  return Array.from({ length: count }, (_, index) => ask(index + 1, `shed-${index + 1}`, at))
}

export type Kept = { value: unknown; version: number }

export type World = {
  clock: MockClock
  /** The open asks, or a refusal in their place. */
  asks: Row[] | Ran
  /** Who asked, by event id; an id that is not here is unknown to the ledger. */
  actors: Record<number, string>
  /** The path `doctor` reports for the database the command is pointed at. */
  pathOf: (argv: readonly string[]) => string
  /** Answers before the ledger does, or lets it answer. */
  reply: (verb: string, argv: readonly string[]) => Ran | Promise<Ran> | undefined
  cwd: string
  ledgerDb: string | undefined
  /** The verbs run, and the whole commands. */
  ran: string[]
  commands: string[][]
  toasts: string[]
  opened: number
  isPlaced: boolean
  store: Map<string, Kept>
  /** Every key and value written to the store, by this session. */
  written: { key: string; value: unknown }[]
  /** Every call made on the store. */
  calls: string[]
  /** Runs before a call on the store is answered; a promise that never settles is a store that never answers. */
  onStore: (call: string) => unknown
  /** The same for the session's folder. */
  onCwd: () => unknown
}

export const PATH = '/made-up/ledger.db'

/** The engine beneath the mod, for one session. */
export function world(on: On, over: Partial<World> = {}): World {
  const it: World = {
    clock: mock.clock(on, { now: NOW }),
    asks: [],
    actors: {},
    pathOf: () => PATH,
    reply: () => undefined,
    cwd: '/made-up/work',
    ledgerDb: undefined,
    ran: [],
    commands: [],
    toasts: [],
    opened: 0,
    isPlaced: true,
    store: new Map(),
    written: [],
    calls: [],
    onStore: () => undefined,
    onCwd: () => undefined,
    ...over,
  }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.cwd', async () => {
    await it.onCwd()
    return { value: it.cwd }
  })
  on('env.get', (_, e) => ({ value: e.name === 'LEDGER_DB' ? it.ledgerDb : undefined }))
  on('command.register', () => ({ value: { command: 'ledger' } }))
  on('ui.toast', (_, e) => {
    it.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.open', () => {
    it.opened += 1
    return { value: it.isPlaced ? { isPlaced: true } : { isPlaced: false, reason: 'no room' } } as never
  })
  on('store.get', async (_, e) => {
    it.calls.push('get')
    await it.onStore('get')
    const kept = it.store.get(e.key)
    return e.isVersioned === true ? { value: kept?.value, version: kept?.version ?? 0 } : { value: kept?.value }
  })
  on('store.set', async (_, e) => {
    it.calls.push('set')
    await it.onStore('set')
    const version = it.store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isSet: false, version } }
    put(it, e.key, e.value)
    it.written.push({ key: e.key, value: e.value })
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: version + 1 } }
  })
  on('store.delete', async (_, e) => {
    it.calls.push('delete')
    await it.onStore('delete')
    const version = it.store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isDeleted: false, version } }
    it.store.delete(e.key)
    return { value: e.ifVersion === undefined ? undefined : { isDeleted: true, version: 0 } }
  })
  on('process.run', async (_, e) => {
    const verb = e.argv.find(word => (READ_VERBS as readonly string[]).includes(word)) ?? ''
    it.ran.push(verb)
    it.commands.push([...e.argv])
    return { value: await (it.reply(verb, e.argv) ?? answer(it, verb, e.argv)) }
  })
  return it
}

function answer(it: World, verb: string, argv: readonly string[]): Ran {
  switch (verb) {
    case 'doctor':
      return ok({ path: it.pathOf(argv), schema_version: 10, search: { status: 'current', new_events: 0 }, expired_claims: { status: 'ok', items: [] } })
    case 'questions': {
      if (!Array.isArray(it.asks)) return it.asks
      if (it.asks.length === 0) return refused('empty', 'no open questions')
      return ok({ questions: it.asks.slice(0, 1000), limit: 1000, truncated: it.asks.length > 1000 })
    }
    case 'events': {
      const ids = argv.flatMap((word, index) => (argv[index - 1] === '--id' ? [Number(word)] : []))
      const unknown = ids.find(id => it.actors[id] === undefined)
      if (unknown !== undefined) return refused('not_found', `event not found: ${unknown}`)
      return ok({ events: ids.map(id => ({ id, kind: 'decision.asked', item_id: 'x', actor: it.actors[id], harness: 'cli', model: null, session: null, recorded_at: '', payload: {} })), limit: null, truncated: false })
    }
    case 'query':
      return ok({ items: ITEMS, limit: 5000, truncated: false })
    case 'ready':
      return ok({ items: [], limit: 5000, truncated: false })
    case 'decisions':
      return refused('empty', 'no matching rows')
    case 'card':
      return ok({ item_id: argv[argv.length - 1], type: 'ticket', title: 'Paint the fence', status: 'open', next_step: 'Buy paint.', open_questions: [], source_event_ids: [] })
    case 'export-item':
      return ok({ completeness: { events_on_item: 0, events_returned: 0, events_decayed: 0 }, events: [] })
    default:
      return refused('unknown', `unknown verb in ${argv.join(' ')}`)
  }
}

const item = (id: string, type: string, status: string): Row => ({ item_id: id, type, title: `title of ${id}`, status, owner: null, claim: status === 'claimed' ? 'painter' : null, created_at: '2030-01-01T00:00:00Z', updated_at: '2030-01-01T00:00:00Z' })
const ITEMS = [item('gate', 'decision', 'open'), item('roof', 'ticket', 'blocked'), item('barn', 'ticket', 'claimed')]

/** Another session writes to the shared store. */
export function put(it: World, key: string, value: unknown): void {
  it.store.set(key, { value, version: (it.store.get(key)?.version ?? 0) + 1 })
}

export const KEY = (): Promise<string> => keyFor(PATH)

export type Entry = { v: number; readAt: number | null; asks: [number, number | null][] | null; claim: { by: string; until: number } | null }

/** The shared entry of the ledger at PATH, as it stands. */
export async function shared(it: World, path = PATH): Promise<Entry | undefined> {
  return it.store.get(await keyFor(path))?.value as Entry | undefined
}

/** What another session has shared: the asks it read at `readAt`, and its claim. */
export function entry(readAt: number | null, asks: [number, number | null][] | null, claim: Entry['claim'] = null): Entry {
  return { v: 1, readAt, asks, claim }
}

export function count(it: World, verb: string): number {
  return it.ran.filter(one => one === verb).length
}

/** Starts the session and lets the readings it began come in. */
export async function begin($: Engine, it: World): Promise<void> {
  await $.session.start({ cwd: it.cwd, surface: 'terminal', isInteractive: true })
  await it.clock.settle()
}

export async function end($: Engine, reason: 'clear' | 'other' = 'other'): Promise<void> {
  await $.session.end({ reason, sessionId: 'made-up' } as never)
}

export const BAND = {
  plugin: 'ledger',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 100, scroll: { offset: 0, bodyRows: 4 }, view: {} },
} as const

export const PANE = {
  plugin: 'ledger',
  component: 'Pane',
  requestId: 'ledger',
  props: { title: 'Ledger', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

/** `/ledger <args>` as the person types it. */
export async function typed($: Engine, it: World, args: string): Promise<void> {
  await $.command.run({ command: 'ledger', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
  await it.clock.settle()
}

/** What the band says, or undefined when it draws nothing of its own. */
export async function band($: Engine, surface: 'terminal' | 'desktop' = 'terminal'): Promise<string | undefined> {
  const ui = await $.ui.mount({ ...BAND, surface })
  const text = (await ui.find({ type: 'Text', text: /open asks?\b/ }))?.text
  await ui.unmount()
  return text
}

/** Every string of a tree in order, with the engine's own drawing as `<engine>`. */
export function words(node: unknown): string {
  if (typeof node === 'string') return node
  if (typeof node !== 'object' || node === null) return ''
  const drawn = node as { type?: string; children?: unknown[] }
  if (drawn.type === 'engine') return '<engine>'
  return (drawn.children ?? []).map(words).join('')
}
