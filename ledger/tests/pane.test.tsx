import { describe, expect, mock, test } from 'claude-code/testing'
import type { MockClock, TestBody } from 'claude-code/testing'

import type { View } from '../types'
import { READ_VERBS, cliFrom, parseCard, parseDecisions, parseDoctor, parseEvents, parseHits, parseItems, sourceOf } from '../hooks/cli'
import { NO_ASKS } from '../hooks/model'
import { draw } from '../hooks/screens'
import { LEDGER_0_1_18_TICKET_EXPORT_STDOUT } from './ledger-0.1.18-ticket-export'
import { LEDGER_0_1_20_DOCUMENTS_EXPORT_ITEM_STDOUT } from './ledger-0.1.20-documents'
import {
  LEDGER_0_7_0_CARD_HEDGE_STDOUT,
  LEDGER_0_7_0_CARD_NONE_STDOUT,
  LEDGER_0_7_0_CARD_POND_STDOUT,
  LEDGER_0_7_0_DECISIONS_STDOUT,
  LEDGER_0_7_0_DOCTOR_STDOUT,
  LEDGER_0_7_0_EXPORT_POND_STDOUT,
  LEDGER_0_7_0_MISSING_DECISIONS_STDOUT,
  LEDGER_0_7_0_MISSING_DOCTOR_STDOUT,
  LEDGER_0_7_0_MISSING_QUERY_STDOUT,
  LEDGER_0_7_0_MISSING_READY_STDOUT,
  LEDGER_0_7_0_QUERY_STDOUT,
  LEDGER_0_7_0_READY_STDOUT,
  LEDGER_0_7_0_SEARCH_STDOUT,
  LEDGER_0_7_0_VERIFY_STDOUT,
} from './ledger-0.7.0'
import type { Act, Ui } from '../hooks/screens'

const PANE = {
  plugin: 'ledger',
  component: 'Pane',
  requestId: 'ledger',
  props: {
    title: 'Ledger',
    isFocused: false,
    bodyColumns: 100,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

type Ran = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: boolean; isStderrTruncated: boolean }

function ok(data: unknown): Ran {
  return { exitCode: 0, stdout: JSON.stringify({ ok: true, data, error: null }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
}

function refused(code: string, message: string): Ran {
  return { exitCode: 1, stdout: JSON.stringify({ ok: false, data: null, error: { code, message } }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
}

function row(id: string, type: string, status: string, updated: string, created = updated, claim: string | null = null): Record<string, unknown> {
  return { item_id: id, type, title: `title of ${id}`, status, owner: null, claim, created_at: created, updated_at: updated }
}

const ITEMS = [
  row('A1', 'ticket', 'open', '2026-11-05T10:00:00Z'),
  row('B2', 'ticket', 'blocked', '2026-11-01T10:00:00Z'),
  row('C3', 'ticket', 'closed', '2026-11-04T10:00:00Z'),
  row('D1', 'decision', 'open', '2026-11-03T10:00:00Z', '2026-10-01T10:00:00Z'),
  row('D2', 'decision', 'open', '2026-11-03T10:00:00Z', '2026-10-20T10:00:00Z'),
  row('E4', 'ticket', 'claimed', '2026-11-05T09:00:00Z', '2026-11-05T09:00:00Z', 'seat-1'),
]

const CARD = {
  item_id: 'A1',
  type: 'ticket',
  title: 'title of A1',
  status: 'open',
  owner: null,
  claim: null,
  next_step: 'Build it.',
  open_questions: [],
  blockers: [],
  notes: [{ event_id: 2, text: 'a note on A1' }],
  progress: [],
  links: [{ rel: 'pr', target: 'https://github.com/o/r/pull/7' }],
  decisions: [],
  decision_records: [],
  tried: [],
  stop: null,
  footer: 'This card is a projection; the events are the authority (ledger export-item -- A1)',
  revision: { id: 2, hash: 'abc' },
  source_event_ids: [1, 2],
}

const LOG = {
  completeness: { events_on_item: 3, events_returned: 3, events_decayed: 0 },
  events: [
    { id: 1, kind: 'item.created', actor: 'seat-1', harness: 'claude-code', model: null, recorded_at: '2026-11-05T09:00:00Z', payload: { type: 'ticket', title: 'title of A1' } },
    { id: 2, kind: 'item.note', actor: 'seat-1', harness: 'claude-code', model: null, recorded_at: '2026-11-05T10:00:00Z', payload: { text: 'a note on A1' } },
    { id: 3, kind: 'item.linked', actor: 'seat-1', harness: 'claude-code', model: null, recorded_at: '2026-11-05T10:30:00Z', payload: { rel: 'pr', target: 'https://github.com/o/r/pull/7' } },
  ],
}

const DECISIONS = {
  decisions: [
    {
      decision_event_id: 21587,
      item_id: 'D1',
      effect: 'ADR 1 accepted',
      who: 'Owner',
      who_kind: 'person',
      standing: 'settled',
      verbatim: 'no quote on file',
      recorded_at: '2026-11-01T19:42:55Z',
      tags: [{ type: 'project', id: 'foundry' }],
      superseded_by: null,
      result: null,
      evidence: null,
      phase: 'close',
    },
  ],
}

/** The ledger as the test's process runner answers it, keyed by the verb in argv. */
function answer(argv: readonly string[]): Ran {
  const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
  switch (verb) {
    case 'doctor':
      return ok({ path: '/db/home.db', schema_version: 9, search: { status: 'current', new_events: 0 }, expired_claims: { status: 'ok', items: [] } })
    case 'query':
      return ok({ items: ITEMS, limit: 5000, truncated: false })
    case 'ready':
      return ok({ items: [ITEMS[0]], limit: 5000, truncated: false })
    case 'decisions':
      return ok(DECISIONS)
    case 'questions':
      // An older ledger: Needs you draws the open decision items in the asks' place. The asks have test files of their own.
      return refused('usage', "argument verb: invalid choice: 'questions' (choose from 'doctor', 'query')")
    case 'card':
      return argv.includes('A1') ? ok(CARD) : refused('not_found', `no item ${argv[argv.length - 1]}`)
    case 'export-item':
      return argv.includes('A1') ? ok(LOG) : refused('not_found', `no item ${argv[argv.length - 1]}`)
    case 'search':
      return ok({
        cards: [
          { id: 'EN1', item_id: 'EN1', doc_type: 'item', title: 'the merge train', snippet: 'ticket closed', date: '2026-10-20T01:52:47Z', score: 1.3, status: 'closed' },
          { id: 'event:9', item_id: null, doc_type: 'utterance', title: 'words about the train', snippet: 'the [train]', date: '2026-11-05T12:14:56Z', score: 8.8 },
        ],
      })
    case 'verify':
      return ok({ events: 3 })
    default:
      return refused('unknown', `unknown verb in ${argv.join(' ')}`)
  }
}

type On = Parameters<TestBody>[1]

/** `/ledger <args>` as the person types it. */
function command(args: string) {
  return { command: 'ledger', args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: true, columns: 120 } }
}

/** The engine beneath the plugin: a clock, a command registry, a pane, a session, and a ledger that answers. */
function engine(on: On, seen: string[][], reply: (argv: readonly string[]) => Ran | Promise<Ran> = answer, copies: string[] = []): MockClock {
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'ledger' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.copy', (_, e) => {
    copies.push(e.text)
    return { value: { isCopied: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', async (_, e) => {
    seen.push([...e.argv])
    return { value: await reply(e.argv) }
  })
  return clock
}

describe('the ledger pane', () => {
  test('home draws the counts, the bars and the tiles, on every surface', async ($, on) => {
    const seen: string[][] = []
    engine(on, seen)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(''))

    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'refresh' })

      expect((await ui.find({ type: 'Text', text: /schema 9/ }))?.text).toContain('/db/home.db · schema 9')
      expect((await ui.find({ key: 'tile-ready' }))?.text).toBe('1 ready')
      expect((await ui.find({ key: 'tile-blocked' }))?.text).toBe('1 blocked')
      expect((await ui.find({ key: 'tile-decisions' }))?.text).toBe('2 open decisions')
      expect((await ui.find({ key: 'tile-claimed' }))?.text).toBe('1 claimed')
      expect(await ui.find({ key: 'tile-expired' })).toBe(undefined)
      // The ticket bar is the widest; the decision bar is scaled to it.
      expect((await ui.find({ key: 'type-button-ticket' }))?.text.trim()).toBe('ticket')
      expect((await ui.findAll({ type: 'Text', text: /█/ })).length).toBeGreaterThan(1)
      expect((await ui.find({ type: 'Text', text: /2 open/ }))?.text).toContain('2 open')
      expect((await ui.find({ key: 'claim-E4' }))?.text).toContain('seat-1')
      await ui.unmount()
    }
  })

  test('the pane runs read verbs only', async ($, on) => {
    const seen: string[][] = []
    engine(on, seen)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('A1'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'tab-home' })
    await ui.press({ key: 'verify' })

    expect(seen.length).toBeGreaterThan(4)
    for (const argv of seen) {
      expect(argv[0]).toBe('ledger')
      expect(argv[1]).toBe('--json')
      expect((READ_VERBS as readonly string[]).includes(argv[2] ?? '')).toBe(true)
      for (const write of ['new', 'note', 'state', 'claim', 'elect', 'append', 'restore']) expect(argv).not.toContain(write)
    }
    await ui.unmount()
  })

  test('a tile lists the items under its filter, and a row opens the item', async ($, on) => {
    engine(on, [])
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(''))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })

    await ui.press({ key: 'tile-blocked' })
    expect((await ui.find({ key: 'status' }))?.props.value).toBe('blocked')
    expect((await ui.find({ key: 'row-B2' }))?.text).toContain('title of B2')
    expect(await ui.find({ key: 'row-A1' })).toBe(undefined)

    await ui.select({ key: 'status', value: 'all' })
    expect((await ui.find({ type: 'Text', text: /6 items/ }))?.text).toContain('6 items')
    // Claimed first, then open, blocked, closed.
    const rows = await ui.findAll({ type: 'Button', text: /title of/ })
    expect(rows.map(one => one.key)).toEqual(['row-E4', 'row-A1', 'row-D1', 'row-D2', 'row-B2', 'row-C3'])
    // Each row's status is told by its glyph, not by its color alone.
    expect(rows.map(one => one.text.trim().charAt(0))).toEqual(['◆', '●', '●', '●', '✖', '○'])

    await ui.press({ key: 'row-A1' })
    expect((await ui.find({ type: 'Text', text: /^Build it\.$/ }))?.text).toBe('Build it.')
    expect((await ui.find({ type: 'Text', text: /a note on A1/ }))?.text).toContain('a note on A1')
    expect((await ui.find({ type: 'Link' }))?.props.href).toBe('https://github.com/o/r/pull/7')
    expect((await ui.find({ type: 'Text', text: /3 events/ }))?.text).toContain('3 events')
    expect((await ui.findAll({ type: 'Text', text: /^item\.(created|note|linked)\s*$/ })).length).toBe(3)
    expect((await ui.find({ type: 'Text', text: /projection/ }))?.text).toContain('the events are the authority')

    await ui.press({ key: 'back' })
    expect((await ui.find({ key: 'row-A1' }))?.text).toContain('title of A1')
    await ui.unmount()
  })

  test('needs-you puts the oldest open decision first and the blocked item after', async ($, on) => {
    engine(on, [])
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('needs'))
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    await ui.press({ key: 'refresh' })

    const decisions = await ui.findAll({ type: 'Button', text: /title of D/ })
    expect(decisions.map(one => one.key)).toEqual(['decision-D1', 'decision-D2'])
    expect((await ui.find({ key: 'blocked-B2' }))?.text).toContain('title of B2')
    expect((await ui.find({ key: 'claimed-E4' }))?.text).toContain('seat-1')
    expect((await ui.find({ type: 'Text', text: /No claim has outlived/ }))?.text).toContain('No claim has outlived its lease.')
    await ui.unmount()
  })

  test('a decision row expands to the words it rests on', async ($, on) => {
    engine(on, [])
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('decisions'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })

    expect((await ui.find({ key: 'decision-row-21587' }))?.text).toContain('ADR 1 accepted')
    expect(await ui.find({ type: 'Text', text: /no quote on file/ })).toBe(undefined)
    await ui.press({ key: 'decision-row-21587' })
    expect((await ui.find({ type: 'Text', text: /no quote on file/ }))?.text).toBe('no quote on file')
    expect((await ui.find({ type: 'Text', text: /project:foundry/ }))?.text).toContain('phase close')
    await ui.select({ key: 'standing', value: 'lean' })
    expect((await ui.find({ type: 'Text', text: /0 decisions/ }))?.text).toContain('0 decisions')
    await ui.unmount()
  })

  test('the search field asks the ledger and lists the hits; an item hit opens', async ($, on) => {
    const seen: string[][] = []
    engine(on, seen)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('search'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })

    await ui.input({ key: 'query', text: 'merge train' })
    expect(seen.some(argv => argv.includes('search') && argv.includes('merge') && argv.includes('train'))).toBe(true)
    expect((await ui.find({ type: 'Text', text: /2 results/ }))?.text).toContain('2 results for "merge train"')
    expect((await ui.find({ key: 'hit-open-EN1' }))?.text).toContain('the merge train')
    expect((await ui.find({ type: 'Text', text: /words about the train/ }))?.text).toContain('words about the train')
    await ui.unmount()
  })

  test('words typed after the command search; one unknown word falls back to a search', async ($, on) => {
    const seen: string[][] = []
    engine(on, seen)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('ZZ-9'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    expect(seen.some(argv => argv.includes('card') && argv.includes('ZZ-9'))).toBe(true)
    expect(seen.find(argv => argv.includes('card'))?.slice(-2)).toEqual(['--', 'ZZ-9'])
    expect(seen.find(argv => argv.includes('export-item'))?.slice(-2)).toEqual(['--', 'ZZ-9'])
    expect(seen.some(argv => argv.includes('search') && argv.includes('ZZ-9'))).toBe(true)
    expect((await ui.find({ key: 'query' }))?.props.value).toBe('ZZ-9')
    await ui.unmount()
  })

  test('search words follow a --, so a word that starts with a dash is never read as a flag', async ($, on) => {
    const seen: string[][] = []
    engine(on, seen)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('search'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    await ui.input({ key: 'query', text: '--db /elsewhere.db -x merge' })
    const argv = seen.find(one => one.includes('search') && one.includes('-x'))
    expect(argv).toBeDefined()
    expect(argv!.slice(argv!.indexOf('--limit') + 2)).toEqual(['--', '--db', '/elsewhere.db', '-x', 'merge'])
    await ui.unmount()
  })

  test('the timer re-reads every screen but Search, where a re-read would clear the typing', { options: { band: false } }, async ($, on) => {
    const seen: string[][] = []
    const clock = engine(on, seen)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('merge train'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /results for/ }))?.text).toContain('"merge train"')

    const onSearch = seen.length
    await clock.advance(60_000)
    expect(seen.length).toBe(onSearch)

    await ui.press({ key: 'tab-home' })
    const onHome = seen.length
    await clock.advance(60_000)
    expect(seen.length).toBeGreaterThan(onHome)
    expect(seen.slice(onHome).some(argv => argv.includes('doctor'))).toBe(true)
    await ui.unmount()
  })

  test('verify shows the chain result on Home', async ($, on) => {
    engine(on, [])
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(''))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /not verified/ }))?.text).toBe('not verified this session')
    await ui.press({ key: 'verify' })
    expect((await ui.find({ type: 'Text', text: /ok, 3 events/ }))?.text).toContain('● ok, 3 events')
    await ui.unmount()
  })

  test('a missing database shows the quick start, not an error', async ($, on) => {
    engine(on, [], () => refused('refused', 'database does not exist: /db/home.db'))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(''))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /No ledger database yet/ }))?.text).toBe('No ledger database yet')
    expect((await ui.find({ type: 'Code' }))?.props.language).toBe('sh')
    expect((await ui.findAll({ type: 'Text' })).filter(one => one.props.color === 'error')).toEqual([])
    await ui.unmount()
  })

  test('a database that disappears after a read shows the quick start alone, not stale rows', async ($, on) => {
    let gone = false
    engine(on, [], argv => (gone ? refused('refused', 'database does not exist: /db/home.db') : answer(argv)))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('items'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'row-A1' })).toBeDefined()
    gone = true
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /No ledger database yet/ }))?.text).toBe('No ledger database yet')
    expect(await ui.find({ key: 'row-A1' })).toBe(undefined)
    await ui.unmount()
  })

  test('an expired claim with the longest id on Needs you is drawn in full', async ($, on) => {
    const doctor = { path: '/db/home.db', schema_version: 9, search: { status: 'current', new_events: 0 }, expired_claims: { status: 'expired', items: [{ item_id: 'LONGITEM-123', holder: 'seat-9', expires_at: '2026-11-05T00:00:00Z' }] } }
    engine(on, [], argv => (argv.includes('doctor') ? ok(doctor) : answer(argv)))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('needs'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'expired-LONGITEM-123' }))?.text).toContain('LONGITEM-123')
    await ui.unmount()
  })

  test('an expired claim opened from Needs you steps to the next expired claim', async ($, on) => {
    const doctor = { path: '/db/home.db', schema_version: 9, search: { status: 'current', new_events: 0 }, expired_claims: { status: 'expired', items: [{ item_id: 'A1', holder: 'seat-9', expires_at: '2026-11-05T00:00:00Z' }, { item_id: 'L1', holder: 'seat-8', expires_at: '2026-11-05T00:00:00Z' }] } }
    engine(on, [], argv => (argv.includes('doctor') ? ok(doctor) : loopReply()(argv)))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('needs'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'expired-A1' })
    expect(await ui.find({ key: 'prev-item' })).toBe(undefined)
    expect((await ui.find({ key: 'next-item' }))?.props.hotkey).toBe('f')
    await ui.unmount()
  })

  test('a decision opened from the Decisions list steps to the next decision item', async ($, on) => {
    const two = { decisions: [{ ...DECISIONS.decisions[0]!, decision_event_id: 1, item_id: 'A1' }, { ...DECISIONS.decisions[0]!, decision_event_id: 2, item_id: 'L1' }] }
    engine(on, [], argv => (argv.includes('decisions') ? ok(two) : loopReply()(argv)))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('decisions'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'decision-row-1' })
    await ui.press({ key: 'decision-open-1' })
    // The list holds two items; the one opened from it has a neighbour.
    const neighbours = await Promise.all([ui.find({ key: 'prev-item' }), ui.find({ key: 'next-item' })])
    expect(neighbours.filter(one => one !== undefined).length).toBe(1)
    await ui.unmount()
  })

  test('an item with two decision records is stepped past, not reloaded', async ($, on) => {
    const three = {
      decisions: [
        { ...DECISIONS.decisions[0]!, decision_event_id: 3, item_id: 'A1' },
        { ...DECISIONS.decisions[0]!, decision_event_id: 2, item_id: 'A1' },
        { ...DECISIONS.decisions[0]!, decision_event_id: 1, item_id: 'L1' },
      ],
    }
    engine(on, [], argv => (argv.includes('decisions') ? ok(three) : loopReply()(argv)))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('decisions'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'decision-row-2' })
    await ui.press({ key: 'decision-open-2' })
    expect((await ui.find({ type: 'Text', text: /^A1$/ }))?.text).toBe('A1')
    await ui.press({ key: 'next-item' })
    expect((await ui.find({ type: 'Text', text: /^L1$/ }))?.text).toBe('L1')
    await ui.unmount()
  })

  test('a command that cannot start is said plainly', async ($, on) => {
    mock.clock(on)
    on('command.register', () => ({ value: { command: 'ledger' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('process.run', () => ({ deny: 'spawn ledger ENOENT' }))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(''))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /could not run ledger/ }))?.text).toContain('could not run ledger')
    await ui.unmount()
  })

  test('a value an earlier version stored is declined', async ($, on) => {
    on('state.get', () => ({ value: { value: { screen: 'items', items: 'not a list' }, version: 1 } }))
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect((await ui.find({ key: 'tab-home' }))?.props.variant).toBe('primary')
    await ui.unmount()
  })
})

const BOUNDED_CARD = {
  ...CARD,
  item_id: 'X1',
  type: 'initiative',
  title: 'title of X1',
  status: 'claimed',
  claim: 'seat-1',
  next_step: 'Resume with: ledger resume --item=X1',
  // The card dropped every one of these to fit its word bound, and says so.
  links: [{ event_id: 40, rel: 'duplicated-by', target: 'X9' }],
  notes: [],
  decisions: [],
  decision_records: [],
  tried: [],
  stop: null,
  truncated: ['links', 'notes'],
  open_questions: [
    {
      asked_event_id: 3,
      question: 'Ship it?',
      ask: 'ship',
      options: [{ label: 'Ship', description: 'clipped by the card' }],
      recommendation: 'A',
      default: 'A',
      unblocks: '',
      effort: '',
      added: '',
    },
  ],
}

function event(id: number, kind: string, payload: Record<string, unknown>): Record<string, unknown> {
  return { id, kind, actor: 'seat-1', harness: 'claude-code', model: null, recorded_at: '2026-10-30T12:00:00Z', payload }
}

const MANY_LINKS = Array.from({ length: 21 }, (_, index) => event(100 + index, 'item.linked', { rel: 'item', target: `member-${index}` }))

const BOUNDED_LOG = {
  completeness: { events_on_item: 30, events_returned: 30, events_decayed: 0 },
  events: [
    event(1, 'item.created', { type: 'initiative', title: 'title of X1', source: 'roadmaps/wave.md:69@abc123' }),
    event(2, 'item.state', { status: 'claimed', claim: 'seat-1', expires_at: '2026-11-07T14:02:00.000Z' }),
    event(3, 'decision.asked', { question: 'Ship it?', options: [{ label: 'Ship', description: 'ship now' }, { label: 'Wait', description: 'wait a week' }] }),
    event(4, 'decision.elected', { question: 'Merge now?', chosen: 'merge now', rejected: ['wait', 'close'], scope: 'this PR', quote_ref: 5, asked_event_id: 3 }),
    event(6, 'decision.recorded', { who: 'Andrew', who_kind: 'person', standing: 'settled', effect: 'ADR accepted', tags: [{ type: 'project', id: 'foundry' }], verbatim: 'accept', phase: 'close' }),
    event(7, 'item.stopped', { point: 'waiting on review', phase: 'review', skills: ['review'], refs: ['org/repo#7', 'notes/plan.md:3'] }),
    event(8, 'item.tried', { what: 'bump the pin', outcome: 'tests red', evidence: 'logs/1.txt' }),
    event(9, 'review.recorded', { round: 1, verdict: 'changes', findings: ['a finding'] }),
    event(10, 'item.note', { text: 'a plain note' }),
    event(11, 'item.spec', { version: 1, title: 'the spec', body_md: 'first line\nsecond line', size: 'S' }),
    event(12, 'item.linked', { rel: 'url', target: 'https://example.test/doc' }),
    event(13, 'item.linked', { rel: 'url', target: 'notes/local.md' }),
    ...MANY_LINKS,
  ],
}

function boundedReply(log: Ran): (argv: readonly string[]) => Ran {
  return argv => {
    const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
    if (argv.includes('X1') && verb === 'card') return ok(BOUNDED_CARD)
    if (argv.includes('X1') && verb === 'export-item') return log
    return answer(argv)
  }
}

describe('the item screen draws from the item\'s own events', () => {
  test('every section the bounded card dropped is drawn from the events, and the card keeps its own', async ($, on) => {
    engine(on, [], boundedReply(ok(BOUNDED_LOG)))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('X1'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })

    // The card's own: next step, duplicated-by.
    expect((await ui.find({ type: 'Text', text: /Resume with/ }))?.text).toContain('ledger resume --item=X1')
    expect((await ui.find({ key: 'duplicate-0' }))?.text).toContain('X9')
    // The header line: mint source, created day, lease end.
    expect((await ui.find({ type: 'Text', text: /^minted / }))?.text).toMatch(/^minted Oct \d+ from roadmaps\/wave\.md:69@abc123 · lease ends Nov \d+ \d\d:\d\d$/)
    // All 23 links, though the card carried none of them.
    expect((await ui.findAll({ type: 'Text', text: /^member-\d+$/ })).length).toBe(21)
    expect((await ui.find({ type: 'Link', text: /example\.test/ }))?.props.href).toBe('https://example.test/doc')
    // Elections: chosen, rejected, scope and quote reference.
    const election = await ui.find({ key: 'election-4' })
    expect(election?.text).toContain('Merge now? → merge now')
    expect(election?.text).toContain('rejected: wait | close')
    expect(election?.text).toContain('scope: this PR')
    expect(election?.text).toContain('on these words: #5')
    // Decision records, stop, tried, reviews, notes, spec.
    expect((await ui.find({ key: 'record-6' }))?.text).toContain('ADR accepted')
    expect((await ui.find({ key: 'stop' }))?.text).toContain('waiting on review')
    expect((await ui.find({ key: 'tried-8' }))?.text).toContain('outcome: tests red')
    expect((await ui.find({ key: 'review-9' }))?.text).toContain('a finding')
    expect((await ui.find({ key: 'note-10' }))?.text).toContain('a plain note')
    expect((await ui.find({ key: 'spec' }))?.text).toContain('second line')
    await ui.unmount()
  })

  test('an ask shows its options in full, from the ask event', async ($, on) => {
    engine(on, [], boundedReply(ok(BOUNDED_LOG)))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('X1'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })

    const options = await ui.find({ key: 'options' })
    expect(options?.text).toContain('A) Ship — ship now')
    expect(options?.text).toContain('B) Wait — wait a week')
    expect(options?.text).not.toContain('clipped by the card')
    await ui.unmount()
  })

  test('url link targets and stop refs copy', async ($, on) => {
    const copies: string[] = []
    engine(on, [], boundedReply(ok(BOUNDED_LOG)), copies)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('X1'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })

    await ui.press({ key: 'copy-link-12' })
    await ui.press({ key: 'copy-link-13' })
    await ui.press({ key: 'copy-ref-1' })
    expect(copies).toEqual(['https://example.test/doc', 'notes/local.md', 'notes/plan.md:3'])
    // An item link is not copyable.
    expect(await ui.find({ key: 'copy-link-100' })).toBe(undefined)
    await ui.unmount()
  })

  const failures: [string, Ran][] = [
    ['refuses', refused('moving', 'the ledger moved while reading')],
    ['answers with no event list', ok({ item_id: 'X1' })],
    ['answers with nothing', ok(null)],
  ]
  for (const [name, log] of failures) {
    test(`an export-item that ${name} says so and keeps the card's own sections`, async ($, on) => {
      engine(on, [], boundedReply(log))
      await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
      await $.command.run(command('X1'))
      const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
      await ui.press({ key: 'refresh' })

      expect((await ui.find({ key: 'events-failed' }))?.text).toContain('could not read the events of X1')
      expect((await ui.find({ key: 'events-failed' }))?.text).toContain('are not shown')
      expect((await ui.find({ type: 'Text', text: /Resume with/ }))?.text).toContain('ledger resume --item=X1')
      expect((await ui.find({ key: 'duplicate-0' }))?.text).toContain('X9')
      expect(await ui.find({ key: 'event-sections' })).toBe(undefined)
      expect(await ui.find({ key: 'stop' })).toBe(undefined)
      await ui.unmount()
    })
  }
})

/* The item screen's layout: strip, Now, timeline, navigation, width bands and error states. */

type Node = { type: string; props: Record<string, unknown> }

/** The elements as plain data, one constructor per tag, as the engine hands them out; for reading a drawn tree without an engine. */
const FAKE = Object.fromEntries(['Box', 'Text', 'Button', 'Input', 'Select', 'Link', 'Code'].map(type => [type, (props: Record<string, unknown>) => ({ type, props })])) as unknown as Ui

function nodes(tree: unknown, into: Node[] = []): Node[] {
  if (Array.isArray(tree)) {
    for (const one of tree) nodes(one, into)
  } else if (typeof tree === 'object' && tree !== null && 'type' in tree && 'props' in tree) {
    const node = tree as Node
    into.push(node)
    nodes(node.props.children, into)
  }
  return into
}

function stamped(id: number, kind: string, payload: Record<string, unknown>, recordedAt: string): Record<string, unknown> {
  return { id, kind, actor: 'seat-1', harness: 'claude-code', model: 'model-x', session: 'sess-1', idempotency_key: `key-${id}`, hash: `hash-${id}`, recorded_at: recordedAt, payload }
}

const FAR_PAST = '2020-01-01T00:00:00.000Z'
const FAR_FUTURE = '2099-01-01T00:00:00.000Z'

const LOOP_CARD = {
  ...CARD,
  item_id: 'L1',
  type: 'ticket',
  title: 'title of L1',
  status: 'claimed',
  claim: 'seat-1',
  next_step: 'Review round 1.',
  blockers: ['A1 has not landed'],
  notes: [],
  links: [],
  open_questions: [
    {
      asked_event_id: 3,
      question: 'Ship it?',
      ask: 'ship',
      options: [{ label: 'Ship', description: 'ship now' }, { label: 'Wait', description: 'wait a week' }],
      recommendation: 'B',
      default: 'B',
      unblocks: '',
      effort: '',
      added: '',
    },
  ],
}

function loopLog(extra: Record<string, unknown>[] = [], lease = FAR_PAST): Ran {
  return ok({
    completeness: { events_on_item: 9 + extra.length, events_returned: 9 + extra.length, events_decayed: 2 },
    events: [
      stamped(1, 'item.created', { type: 'ticket', title: 'title of L1', source: 'roadmaps/x.md:1@abc' }, '2026-10-28T12:00:00Z'),
      stamped(2, 'item.state', { status: 'claimed', claim: 'seat-1', expires_at: lease }, '2026-10-28T12:01:00Z'),
      stamped(3, 'decision.asked', { question: 'Ship it?', options: [{ label: 'Ship', description: 'ship now' }, { label: 'Wait', description: 'wait a week' }] }, '2026-10-28T12:02:00Z'),
      stamped(10, 'loop.intent', { operation: 'build', operation_id: 'b1' }, '2026-10-30T12:00:00Z'),
      stamped(11, 'loop.done', { operation: 'build', operation_id: 'b1', intent_event_id: 10, target: 'https://github.com/o/r/pull/133' }, '2026-10-30T12:17:00Z'),
      stamped(12, 'loop.intent', { operation: 'review', operation_id: 'r1', head: '3c0d5aa1122334455' }, '2026-10-30T12:20:00Z'),
      stamped(13, 'loop.done', { operation: 'review', operation_id: 'r1', intent_event_id: 12, verdict: 'changes', head: '3c0d5aa1122334455' }, '2026-10-30T12:25:00Z'),
      stamped(14, 'item.note', { text: 'a plain note' }, '2026-10-30T12:26:00Z'),
      stamped(15, 'item.linked', { rel: 'pr', target: 'https://github.com/o/r/pull/133' }, '2026-10-30T12:27:00Z'),
      ...extra,
    ],
  })
}

function loopReply(log: Ran = loopLog(), card: Ran = ok(LOOP_CARD)): (argv: readonly string[]) => Ran {
  return argv => {
    const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
    if (argv.includes('L1') && verb === 'card') return card
    if (argv.includes('L1') && verb === 'export-item') return log
    return answer(argv)
  }
}

/** An item with three spec versions and a claim taken against `built` (default 1). */
function specLog(built = 1): Ran {
  return loopLog([
    stamped(20, 'item.spec', { version: 1, title: 'First', body_md: 'first body', size: 'S' }, '2026-10-28T12:30:00Z'),
    stamped(21, 'item.spec', { version: 2, title: 'Second', body_md: 'second **body**', size: 'L' }, '2026-10-29T12:30:00Z'),
    stamped(22, 'item.spec', { version: 3, title: 'Third', body_md: '# Third\n\nthird body', acceptance: '- it works', size: 'M', merge_class: 'MC-2', source: 'plan.md', source_rev: 'abc123' }, '2026-10-30T12:30:00Z'),
    stamped(23, 'item.state', { status: 'claimed', claim: 'seat-1', expires_at: FAR_FUTURE, spec_version: built }, '2026-10-30T12:31:00Z'),
  ])
}

/** The pane's props at another width, or scrolled. */
function paneAt(columns: number, offset = 0, bodyRows = 30) {
  return { ...PANE, props: { ...PANE.props, bodyColumns: columns, scroll: { offset, bodyRows } }, surface: 'terminal' as const }
}

async function openL1($: Parameters<TestBody>[0], on: On, reply = loopReply(), copies: string[] = [], seen: string[][] = []) {
  engine(on, seen, reply, copies)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run(command('L1'))
}

describe('the item screen: strip, Now and the timeline', () => {
  test('the strip has a button per section with its hotkey and count, and no Ticket without ticket notes', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })

    const entries = await Promise.all(['now', 'decisions', 'links', 'timeline', 'spec', 'documents'].map(name => ui.find({ key: `strip-${name}` })))
    expect(entries.map(one => [one?.props.label, one?.props.hotkey])).toEqual([
      ['Now', 'n'],
      ['Decisions –', 'e'],
      ['Links 1', 'l'],
      ['Timeline 9', 't'],
      ['Spec –', 'p'],
      ['Documents –', 'm'],
    ])
    expect(await ui.find({ key: 'strip-ticket' })).toBe(undefined)
    await ui.unmount()
  })

  test('the Spec section draws the current version, every earlier one newest first, and the spec as Markdown', async ($, on) => {
    await openL1($, on, loopReply(specLog()))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })

    expect((await ui.find({ key: 'strip-spec' }))?.props.label).toBe('Spec 3')
    const meta = (await ui.find({ key: 'spec-meta' }))?.text ?? ''
    for (const part of ['v3 of 3', 'size M', 'MC-2', 'source plan.md@abc123', '#22']) expect(meta).toContain(part)
    expect((await ui.find({ key: 'spec-moved' }))?.text).toBe('spec moved')
    // The body and the acceptance criteria are Markdown elements wrapped to the pane width.
    const current = await ui.find({ key: 'spec-current-body-md' })
    expect(current?.type).toBe('Markdown')
    expect(current?.props.text).toBe('# Third\n\nthird body')
    expect((await ui.find({ key: 'spec-current-acceptance-md' }))?.props.text).toBe('- it works')
    expect((await ui.find({ key: 'spec-current-body' }))?.props.width).toBe(98)
    // Earlier versions, newest first, one line each; their bodies are not drawn until pressed.
    const rows = await ui.findAll({ type: 'Button', text: /^[▸▾] v\d+ · / })
    expect(rows.length).toBe(2)
    expect(rows[0]?.text).toMatch(/^▸ v2 · Oct \d+ · size L · #21$/)
    expect(rows[1]?.text).toMatch(/^▸ v1 · Oct \d+ · size S · #20$/)
    expect(await ui.find({ key: 'spec-version-21-text-body-md' })).toBe(undefined)
    await ui.press({ key: 'spec-version-row-21' })
    expect((await ui.find({ key: 'spec-version-21-text-body-md' }))?.props.text).toBe('second **body**')
    expect(await ui.find({ key: 'spec-version-20-text-body-md' })).toBe(undefined)
    // The expansion survives a re-read and folds on a second press.
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'spec-version-21-text-body-md' })).toBeDefined()
    await ui.press({ key: 'spec-version-row-21' })
    expect(await ui.find({ key: 'spec-version-21-text-body-md' })).toBe(undefined)
    await ui.unmount()
  })

  test('opening an earlier spec version leaves the Timeline row closed, and the reverse', async ($, on) => {
    await openL1($, on, loopReply(specLog()))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'spec-version-row-21' })
    expect(await ui.find({ key: 'spec-version-21-text-body-md' })).toBeDefined()
    expect(await ui.find({ key: 'event-detail-21' })).toBe(undefined)
    await ui.press({ key: 'spec-version-row-21' })
    await ui.press({ key: 'event-row-20' })
    expect(await ui.find({ key: 'event-detail-20' })).toBeDefined()
    expect(await ui.find({ key: 'spec-version-20-text-body-md' })).toBe(undefined)
    await ui.unmount()
  })

  test('the Spec section says nothing moved when the claim was taken against the current version', async ($, on) => {
    await openL1($, on, loopReply(specLog(3)))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'spec-meta' })).toBeDefined()
    expect(await ui.find({ key: 'spec-moved' })).toBe(undefined)
    await ui.unmount()
  })

  test('a spec event with no usable body shows its metadata and says the body was not recorded', async ($, on) => {
    const log = loopLog([
      stamped(20, 'item.spec', { version: 1, title: 'no body at all', size: 'S' }, '2026-10-29T10:00:00Z'),
      stamped(21, 'item.spec', { version: 2, title: 'number body', body_md: 42, acceptance: 'still criteria', size: 'M' }, '2026-10-29T11:00:00Z'),
    ])
    await openL1($, on, loopReply(log))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'spec-meta' }))?.text).toContain('v2 of 2')
    expect((await ui.find({ key: 'spec-current-body-missing' }))?.text).toBe('body not recorded')
    expect(await ui.find({ key: 'spec-current-body-md' })).toBe(undefined)
    expect((await ui.find({ key: 'spec-current-acceptance-md' }))?.props.text).toBe('still criteria')
    await ui.press({ key: 'spec-version-row-20' })
    expect((await ui.find({ key: 'spec-version-20-text-body-missing' }))?.text).toBe('body not recorded')
    await ui.unmount()
  })

  test('the strip carries Ticket, on g, when the item has ticket frames, and a frame of an unknown version shows as unreadable', async ($, on) => {
    const round = { round: 1, verdict: 'pass', plan_revision: 1, criteria: ['it works'], passed: [0], findings: ['a nit'], reviewer: 'fresh', evidence: 'work/r.json' }
    await openL1($, on, loopReply(loopLog([stamped(20, 'item.note', { text: `ticket-review:v2 ${JSON.stringify(round)}` }, '2026-10-30T13:00:00Z'), stamped(21, 'item.note', { text: 'ticket-plan:v9 {"revision":4}' }, '2026-10-30T13:01:00Z')])))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'strip-ticket' }))?.props).toMatchObject({ label: 'Ticket 2', hotkey: 'g' })
    expect((await ui.find({ key: 'ticket-round-20' }))?.text).toContain('r1 pass · plan r1 · 1 of 1 criteria · fresh')
    expect((await ui.find({ key: 'ticket-finding-20-0' }))?.text).toContain('- a nit')
    expect((await ui.find({ key: 'ticket-unreadable-21' }))?.text).toContain('ticket-plan:v9 unreadable: format version 9 is not one this pane reads')
    // The unreadable frame is not drawn as a plan revision, and the rest of the screen stands.
    expect(await ui.find({ key: 'ticket-plan-21' })).toBe(undefined)
    expect(await ui.find({ key: 'spec-section' })).toBeDefined()
    expect((await ui.find({ key: 'strip-timeline' }))?.props.label).toBe('Timeline 11')
    await ui.unmount()
  })

  test('a readable v2 plan followed by an unsupported v3 plan: the v3 is drawn first as the unreadable current revision, the v2 without current', async ($, on) => {
    const plan = { schema: 'ticket-plan-card/v2', revision: 1, pass: 'abc123', criteria: ['it works'], steps: [{ name: 'build', status: 'pending' }], open_questions: [] }
    const newer = { ...plan, schema: 'ticket-plan-card/v3', revision: 2 }
    await openL1(
      $,
      on,
      loopReply(loopLog([stamped(30, 'item.note', { text: `ticket-plan:v2 ${JSON.stringify(plan)}` }, '2026-10-30T13:00:00Z'), stamped(31, 'item.note', { text: `ticket-plan:v3 ${JSON.stringify(newer)}` }, '2026-10-30T13:01:00Z')])),
    )
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    const current = (await ui.find({ key: 'ticket-plan-current-unreadable-31' }))?.text
    expect(current).toBe('current · ticket-plan:v3 unreadable: format version 3 is not one this pane reads #31')
    const older = (await ui.find({ key: 'ticket-plan-line-30' }))?.text
    expect(older).toMatch(/^r1 · \w+ \d+ · pass abc123 #30$/)
    expect(older).not.toContain('current')
    // The unreadable current revision is drawn above the older readable one.
    const section = (await ui.find({ key: 'ticket' }))?.text ?? ''
    expect(section.indexOf(current!)).toBeGreaterThan(-1)
    expect(section.indexOf(current!)).toBeLessThan(section.indexOf(older!))
    await ui.unmount()
  })

  test('the Ticket section draws a closed ticket from a captured ledger 0.1.18 export', async ($, on) => {
    const captured = { exitCode: 0, stdout: LEDGER_0_1_18_TICKET_EXPORT_STDOUT, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
    await openL1($, on, loopReply(captured))
    const ui = await $.ui.mount(paneAt(160))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'strip-ticket' }))?.props).toMatchObject({ label: 'Ticket 12', hotkey: 'g' })
    expect((await ui.find({ key: 'section-ticket' }))?.text).toContain('Ticket')
    // The plan revision, current, with each criterion checked by review round 1.
    expect((await ui.find({ key: 'ticket-plan-line-3' }))?.text).toMatch(/^r1 · current · \w+ \d+ · pass 5a1c0de5a1c0de01 #3$/)
    expect((await ui.find({ key: 'ticket-criterion-3-0' }))?.text).toBe('  ✓ Raise zod in the frontend to at least 4.6.6. · round 1')
    expect((await ui.find({ key: 'ticket-criterion-3-3' }))?.text).toBe('  ✓ No deploy. · round 1')
    expect((await ui.find({ key: 'ticket-steps-3' }))?.text).toBe('  steps: orient complete · research complete · plan skipped · build pending · review pending · outward pending')
    expect((await ui.find({ key: 'ticket-skip-3-plan' }))?.text).toBe('  plan skipped: a one-package lockfile-only bump with no design choice')
    // The goes and the review round.
    expect((await ui.find({ key: 'ticket-go-4' }))?.text).toBe('plan go · plan r1 · the person: "Go" #4')
    expect((await ui.find({ key: 'ticket-go-5' }))?.text).toBe('outward go · plan r1 · the person: "Go" #5')
    expect((await ui.find({ key: 'ticket-round-6' }))?.text).toContain('r1 pass · plan r1 · 4 of 4 criteria · fresh-context reviewer #6')
    // Tried records and stop stamps, the last the close.
    expect((await ui.find({ key: 'ticket-tried-8' }))?.text).toContain('[build] builder-core dispatch #8')
    expect((await ui.find({ key: 'ticket-tried-8' }))?.text).toContain('outcome: refused: agent worktree isolation needs a git cwd')
    for (const id of [7, 8, 9, 10, 11]) expect(await ui.find({ key: `ticket-tried-${id}` })).toBeDefined()
    expect((await ui.find({ key: 'ticket-stop-12' }))?.text).toContain('stop [plan] Waiting at plan go for plan revision 1. #12')
    expect((await ui.find({ key: 'ticket-stop-14' }))?.text).toContain('close [close] Merged example/example-app#423')
    expect((await ui.find({ key: 'ticket-stop-14' }))?.text).toContain('next skills: deploy')
    expect(await ui.findAll({ type: 'Text', text: /unreadable:/ })).toHaveLength(0)
    await ui.unmount()
  })

  test('an item with no ticket frames has no Ticket section, even with tried and stop stamps the skill wrote', async ($, on) => {
    const log = loopLog([
      stamped(20, 'item.tried', { what: 'w', phase: 'build', source: 'ticket' }, '2026-10-30T13:00:00Z'),
      stamped(21, 'item.stopped', { point: 'p', phase: 'plan', skills: [], refs: [], source: 'ticket' }, '2026-10-30T13:01:00Z'),
      stamped(22, 'item.note', { text: 'ticket-plan:v02 {}' }, '2026-10-30T13:02:00Z'),
    ])
    await openL1($, on, loopReply(log))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'strip-ticket' })).toBe(undefined)
    expect(await ui.find({ key: 'section-ticket' })).toBe(undefined)
    expect(await ui.find({ key: 'ticket' })).toBe(undefined)
    expect((await ui.find({ key: 'strip-timeline' }))?.props.label).toBe('Timeline 12')
    await ui.unmount()
  })

  test('the pane runs only the read verbs while it draws the Ticket section', async ($, on) => {
    const seen: string[][] = []
    const captured = { exitCode: 0, stdout: LEDGER_0_1_18_TICKET_EXPORT_STDOUT, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
    await openL1($, on, loopReply(captured), [], seen)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'ticket-go-4' })).toBeDefined()
    expect(seen.some(argv => argv.includes('export-item'))).toBe(true)
    for (const argv of seen) {
      expect(argv[1]).toBe('--json')
      expect((READ_VERBS as readonly string[]).includes(argv[2] ?? '')).toBe(true)
    }
    await ui.unmount()
  })

  test('each strip button asks the pane to scroll to its own section header, which is drawn under that key', () => {
    const calls: [string, unknown[]][] = []
    const act = new Proxy({}, { get: (_, name) => (...args: unknown[]) => calls.push([String(name), args]) }) as Act
    const data = JSON.parse(loopLog().stdout).data
    const events = parseEvents(data)
    const view: View = {
      screen: 'item',
      isOpen: true,
      loading: false,
      error: null,
      loadedAt: null,
      refused: [],
      readAt: {},
      source: null,
      isSameRefresh: false,
      doctor: null,
      items: [],
      ready: [],
      decisions: [],
      asks: NO_ASKS,
      typeFilter: 'all',
      statusFilter: 'all',
      standingFilter: 'all',
      page: 0,
      itemId: 'L1',
      item: { ...parseCard(LOOP_CARD), events: events.events, eventsError: null, eventsOnItem: events.onItem, eventsDecayed: events.decayed },
      itemLoading: false,
      itemError: null,
      itemReadAt: null,
      siblings: [],
      history: [],
      timelineOrder: 'newest',
      timelineKind: 'all',
      openEvents: [],
      openSpecs: [],
      expanded: null,
      query: '',
      hits: [],
      searched: null,
      verify: null,
      verifying: false,
    }
    const found = nodes(draw(FAKE, view, act, { width: 100, rows: 30, now: Date.now(), offset: 0, cli: cliFrom({}) }))
    for (const [name, hotkey] of [['now', 'n'], ['decisions', 'e'], ['links', 'l'], ['timeline', 't'], ['spec', 'p'], ['documents', 'm']] as const) {
      const button = found.find(one => one.props.key === `strip-${name}`)
      expect(button?.props.hotkey).toBe(hotkey)
      ;(button?.props.onPress as () => void)()
      expect(calls.pop()).toEqual(['jump', [`section-${name}`]])
      // The anchor the strip scrolls to is drawn, keyed the same.
      expect(found.some(one => one.type === 'Box' && one.props.key === `section-${name}`)).toBe(true)
    }
  })

  test('Now: the claim in words in the error colour once the lease ended, the next step, the stop, the recommended option and the blocker as a row', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })

    const claim = await ui.find({ type: 'Text', text: /^claimed by / })
    expect(claim?.text).toMatch(/^claimed by seat-1 · lease ended \d+[smhd] ago$/)
    expect(claim?.props.color).toBe('error')
    const ended = await ui.find({ type: 'Text', text: /^lease ended; / })
    expect(ended?.text).toBe('lease ended; a takeover may claim it')
    expect(ended?.props.color).toBe('error')
    expect((await ui.find({ type: 'Text', text: /^Review round 1\.$/ }))?.text).toBe('Review round 1.')
    expect((await ui.find({ key: 'stop-none' }))?.text).toContain('none recorded')
    const options = await ui.find({ key: 'options' })
    expect(options?.text).toContain('B) Wait — wait a week  ◀ recommended')
    expect(options?.text).not.toContain('A) Ship — ship now  ◀')
    // The blocker is a pressable row with the item's glyph, id and title from the list the pane holds.
    const blocker = await ui.find({ key: 'blocker-0' })
    expect(blocker?.text).toContain('● A1')
    expect(blocker?.text).toContain('title of A1')
    await ui.unmount()
  })

  test('Now: a lease still running is in words, in the claim colour', async ($, on) => {
    await openL1($, on, loopReply(loopLog([], FAR_FUTURE)))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    const claim = await ui.find({ type: 'Text', text: /^claimed by / })
    expect(claim?.text).toMatch(/^claimed by seat-1 · lease ends in \d+d$/)
    expect(claim?.props.color).toBe('warning')
    expect(await ui.find({ type: 'Text', text: /^lease ended; / })).toBe(undefined)
    await ui.unmount()
  })

  test('Decisions and Links print their placeholders and their empty lines instead of an empty section', async ($, on) => {
    await openL1($, on, loopReply(ok({ completeness: { events_on_item: 1, events_returned: 1, events_decayed: 0 }, events: [stamped(1, 'item.created', { type: 'ticket', title: 't' }, '2026-10-28T12:00:00Z')] })))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'decisions-none' }))?.text).toBe('no decisions on this item')
    expect((await ui.find({ key: 'tagged-here' }))?.text).toContain('LP6-3')
    expect((await ui.find({ key: 'links-none' }))?.text).toContain('ledger link L1 --rel pr --target <url>')
    expect((await ui.find({ key: 'links-in' }))?.text).toContain('related items need ledger links (LP6-3)')
    expect((await ui.find({ key: 'links-docs' }))?.text).toBe('documents: listed under Documents (m)')
    expect((await ui.find({ key: 'spec-none' }))?.text).toBe('no spec recorded')
    await ui.unmount()
  })

  test('an election quoting an utterance the pane cannot fetch says so, and a grant election shows its grant id', async ($, on) => {
    const log = loopLog([
      stamped(30, 'decision.elected', { question: 'Grant?', chosen: 'yes', question_id: 'grant:g7', quote_ref: 20516, quotes: ['go ahead'], asked_event_id: 3 }, '2026-10-30T14:00:00Z'),
    ])
    await openL1($, on, loopReply(log))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    const election = await ui.find({ key: 'election-30' })
    expect(election?.text).toContain('grant:g7')
    expect(election?.text).toContain('on these words: #20516 (not on this item; needs events --id, LP6-5) "go ahead"')
    expect((await ui.find({ key: 'answered-3' }))?.text).toContain('Ship it? → yes')
    await ui.unmount()
  })

  test('the timeline groups by day, folds a loop step into one row with its round and elapsed time, and expands by event id', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })

    const days = await ui.findAll({ type: 'Text', text: /^(Oct \d+) · \d+ events?$/ })
    expect(days.map(one => one.text)).toEqual(['Oct 30 · 6 events', 'Oct 28 · 3 events'])
    const build = await ui.find({ key: 'event-row-11' })
    expect(build?.text).toContain('build r1 → PR #133')
    expect(build?.text).toContain('· 17m')
    expect((await ui.find({ key: 'event-row-13' }))?.text).toContain('review r1 on 3c0d5aa → changes')
    // The folded intents have no rows of their own.
    expect(await ui.find({ key: 'event-row-10' })).toBe(undefined)
    expect(await ui.find({ key: 'event-row-12' })).toBe(undefined)
    expect(await ui.find({ key: 'event-detail-11' })).toBe(undefined)

    await ui.press({ key: 'event-row-11' })
    const detail = await ui.find({ key: 'event-detail-11' })
    // Both events behind the folded row, each with its provenance.
    expect(detail?.text).toContain('#10 loop.intent')
    expect(detail?.text).toContain('#11 loop.done')
    expect(detail?.text).toContain('session sess-1')
    expect(detail?.text).toContain('key key-11')
    expect(detail?.text).toContain('hash hash-11')
    expect(detail?.text).toContain('model model-x')
    expect((await ui.findAll({ type: 'Code' })).map(one => String(one.props.source)).some(source => source.includes('"intent_event_id": 10'))).toBe(true)

    // The expansion is keyed by event id, so a re-read keeps it.
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'event-detail-11' })).toBeDefined()
    await ui.press({ key: 'event-row-11' })
    expect(await ui.find({ key: 'event-detail-11' })).toBe(undefined)
    await ui.unmount()
  })

  test('event rows carry no hotkeys, so dozens of ids never arm a letter', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    const rows = (await ui.findAll({ type: 'Button' })).filter(one => (one.key ?? '').startsWith('event-row-'))
    expect(rows.length).toBeGreaterThan(5)
    for (const row of rows) expect(row.props.hotkey).toBeUndefined()
    await ui.unmount()
  })

  test('the kind filter narrows the timeline, and the order toggle reverses it', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    const keys = async () => (await ui.findAll({ type: 'Button' })).map(one => one.key ?? '').filter(key => key.startsWith('event-row-'))

    expect((await keys())[0]).toBe('event-row-15')
    await ui.press({ key: 'timeline-order' })
    expect((await keys())[0]).toBe('event-row-1')
    await ui.press({ key: 'timeline-order' })

    await ui.select({ key: 'timeline-kind', value: 'loop' })
    expect(await keys()).toEqual(['event-row-13', 'event-row-11'])
    await ui.select({ key: 'timeline-kind', value: 'notes' })
    expect(await keys()).toEqual(['event-row-14'])
    await ui.select({ key: 'timeline-kind', value: 'decisions' })
    expect(await keys()).toEqual(['event-row-3'])
    await ui.select({ key: 'timeline-kind', value: 'provenance' })
    expect(await keys()).toEqual([])
    expect((await ui.find({ key: 'timeline-none' }))?.text).toBe('no provenance events on this item')
    await ui.unmount()
  })

  test('past 40 rows the timeline draws the rows near the window in full and the rest as one line each, with no row dropped', async ($, on) => {
    const many = Array.from({ length: 100 }, (_, index) => stamped(100 + index, 'item.note', { text: `note ${index}` }, '2026-10-29T12:00:00Z'))
    await openL1($, on, loopReply(loopLog(many)))

    const top = await $.ui.mount(paneAt(100, 0, 30))
    await top.press({ key: 'refresh' })
    // Newest first: the head of the list is in the window, the tail is placeholders.
    expect(await top.find({ key: 'event-row-199' })).toBeDefined()
    expect(await top.find({ key: 'event-row-100' })).toBe(undefined)
    expect(await top.find({ key: 'event-100' })).toBeDefined()
    // Every row is present, as a row or a placeholder: 100 notes plus the 7 rows of the other events.
    const drawn = async (pane: typeof top) => (await pane.findAll({ type: 'Box' })).filter(one => /^event-\d+$/.test(one.key ?? '')).length
    expect(await drawn(top)).toBe(100 + 7)
    await top.unmount()

    const down = await $.ui.mount(paneAt(100, 150, 30))
    await down.press({ key: 'refresh' })
    expect(await down.find({ key: 'event-row-199' })).toBe(undefined)
    expect(await down.find({ key: 'event-199' })).toBeDefined()
    const full = (await down.findAll({ type: 'Button' })).filter(one => (one.key ?? '').startsWith('event-row-')).length
    expect(full).toBeGreaterThan(10)
    expect(full).toBeLessThan(100)
    expect(await drawn(down)).toBe(100 + 7)
    await down.unmount()
  })

  test('an expanded row stays drawn in full when the window moves past it', async ($, on) => {
    const many = Array.from({ length: 100 }, (_, index) => stamped(100 + index, 'item.note', { text: `note ${index}` }, '2026-10-29T12:00:00Z'))
    await openL1($, on, loopReply(loopLog(many)))
    const ui = await $.ui.mount(paneAt(100, 0, 30))
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'event-row-199' })
    expect(await ui.find({ key: 'event-detail-199' })).toBeDefined()
    // Oldest first puts the same row far outside the window at the top.
    await ui.press({ key: 'timeline-order' })
    expect(await ui.find({ key: 'event-row-190' })).toBe(undefined)
    expect(await ui.find({ key: 'event-row-199' })).toBeDefined()
    expect(await ui.find({ key: 'event-detail-199' })).toBeDefined()
    await ui.unmount()
  })

  test('a timeline of 40 rows or fewer is drawn whole', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(100, 500, 5))
    await ui.press({ key: 'refresh' })
    expect((await ui.findAll({ type: 'Button' })).filter(one => (one.key ?? '').startsWith('event-row-')).length).toBe(7)
    await ui.unmount()
  })
})

describe('the item header and an ended lease', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`a card that still reads claimed after its lease ended is open in the header, on ${surface}`, async ($, on) => {
      await openL1($, on, loopReply(loopLog([], FAR_PAST)))
      const ui = await $.ui.mount({ ...paneAt(100), surface })
      await ui.press({ key: 'refresh' })
      expect(LOOP_CARD.status).toBe('claimed')
      const header = await ui.find({ key: 'header' })
      expect(header?.text).toContain('● open')
      expect(header?.text).not.toContain('claimed')
      // The claim itself is still told, with its lease.
      expect((await ui.find({ key: 'claim' }))?.text).toMatch(/lease ended/)
      await ui.unmount()
    })
  }

  test('while the lease runs, and when the events could not be read, the header keeps the card\'s claimed', async ($, on) => {
    let log = loopLog([], FAR_FUTURE)
    await openL1($, on, argv => loopReply(log)(argv))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'header' }))?.text).toContain('◆ claimed')
    log = refused('moving', 'the ledger moved while reading')
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'header' }))?.text).toContain('◆ claimed')
    await ui.unmount()
  })
})

describe('the item screen: navigation', () => {
  const LIST_ITEMS = [row('A1', 'ticket', 'open', '2026-11-05T10:00:00Z'), row('L1', 'ticket', 'open', '2026-11-04T10:00:00Z'), row('C3', 'ticket', 'open', '2026-11-03T10:00:00Z')]

  function listReply(argv: readonly string[]): Ran {
    const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
    if (verb === 'query') return ok({ items: LIST_ITEMS, limit: 5000, truncated: false })
    if (verb === 'card' && argv.includes('C3')) return ok({ ...CARD, item_id: 'C3', title: 'title of C3' })
    if (verb === 'export-item' && argv.includes('C3')) return ok({ completeness: { events_on_item: 0, events_returned: 0, events_decayed: 0 }, events: [] })
    return loopReply()(argv)
  }

  test('previous and next step through the list the item was opened from, and stop at its ends', async ($, on) => {
    const seen: string[][] = []
    engine(on, seen, listReply)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('items'))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'row-L1' })

    expect((await ui.find({ key: 'prev-item' }))?.props.hotkey).toBe('a')
    expect((await ui.find({ key: 'next-item' }))?.props.hotkey).toBe('f')
    await ui.press({ key: 'next-item' })
    expect((await ui.find({ type: 'Text', text: /^C3$/ }))?.text).toBe('C3')
    // At the end of the list there is nothing further.
    expect(await ui.find({ key: 'next-item' })).toBe(undefined)
    await ui.press({ key: 'prev-item' })
    await ui.press({ key: 'prev-item' })
    expect((await ui.find({ type: 'Text', text: /^A1$/ }))?.text).toBe('A1')
    expect(await ui.find({ key: 'prev-item' })).toBe(undefined)
    // Stepping is not opening: the history stays empty.
    expect(await ui.find({ key: 'history' })).toBe(undefined)
    // Everything the steps ran was a read.
    for (const argv of seen) expect((READ_VERBS as readonly string[]).includes(argv[2] ?? '')).toBe(true)
    await ui.unmount()
  })

  test('b goes back through the items opened from one another, and x leaves them all', async ($, on) => {
    engine(on, [], listReply)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('items'))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'row-L1' })
    expect(await ui.find({ key: 'history' })).toBe(undefined)

    // The blocker opens A1 from L1: L1 is left on the history.
    await ui.press({ key: 'blocker-0' })
    expect((await ui.find({ type: 'Text', text: /^A1$/ }))?.text).toBe('A1')
    expect((await ui.find({ key: 'history' }))?.props.hotkey).toBe('b')
    await ui.press({ key: 'history' })
    expect((await ui.find({ type: 'Text', text: /^L1$/ }))?.text).toBe('L1')
    expect(await ui.find({ key: 'history' })).toBe(undefined)

    await ui.press({ key: 'blocker-0' })
    await ui.press({ key: 'back' })
    expect((await ui.find({ key: 'row-L1' }))?.text).toContain('title of L1')
    await ui.press({ key: 'row-L1' })
    expect(await ui.find({ key: 'history' })).toBe(undefined)
    await ui.unmount()
  })

  test('a command that opens an item starts a fresh history', async ($, on) => {
    engine(on, [], listReply)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('items'))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'row-L1' })
    await ui.press({ key: 'blocker-0' })
    expect(await ui.find({ key: 'history' })).toBeDefined()

    await $.command.run(command('C3'))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /^C3$/ }))?.text).toBe('C3')
    expect(await ui.find({ key: 'history' })).toBe(undefined)
    await ui.unmount()
  })

  test('o takes the first PR link, else the first url; nothing is drawn with neither', async ($, on) => {
    const copies: string[] = []
    await openL1($, on, loopReply(), copies)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    const open = await ui.find({ key: 'open-link' })
    expect(open?.props).toMatchObject({ label: 'Copy PR link', hotkey: 'o' })
    await ui.press({ key: 'open-link' })
    expect(copies).toEqual(['https://github.com/o/r/pull/133'])
    await ui.unmount()
  })

  test('with only a url link, o copies it; with none, the button is absent', async ($, on) => {
    const copies: string[] = []
    const log = ok({ completeness: { events_on_item: 1, events_returned: 1, events_decayed: 0 }, events: [stamped(1, 'item.linked', { rel: 'url', target: 'notes/a.md' }, '2026-10-30T12:00:00Z')] })
    await openL1($, on, loopReply(log), copies)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'open-link' }))?.props.label).toBe('Copy url')
    await ui.press({ key: 'open-link' })
    expect(copies).toEqual(['notes/a.md'])
    await ui.unmount()
  })
})

describe('the item screen: width bands', () => {
  test('narrow: the header stacks, the strip wraps, and a timeline row puts its summary on a second line', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(60))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'header' }))?.props.flexDirection).toBe('column')
    expect((await ui.find({ key: 'strip' }))?.props.flexWrap).toBe('wrap')
    const row = await ui.find({ key: 'event-row-11' })
    expect(row?.text).toContain('#11')
    expect(row?.text).not.toContain('build r1')
    expect((await ui.find({ type: 'Text', text: /build r1 → PR #133/ }))?.text).toMatch(/^\s+build r1 → PR #133 · 17m$/)
    await ui.unmount()
  })

  test('standard: one row per event, header on one line, no model column, minutes only', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'header' }))?.props.flexDirection).toBeUndefined()
    const row = await ui.find({ key: 'event-row-11' })
    expect(row?.text).toContain('build r1 → PR #133')
    expect(row?.text).not.toContain('model-x')
    expect(row?.text).toMatch(/\d\d:\d\d(?!:)/)
    await ui.unmount()
  })

  test('wide: the model column and the time to the second; an expanded payload sits beside the provenance', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(130))
    await ui.press({ key: 'refresh' })
    const row = await ui.find({ key: 'event-row-11' })
    expect(row?.text).toContain('model-x')
    expect(row?.text).toMatch(/\d\d:\d\d:\d\d/)
    await ui.press({ key: 'event-row-11' })
    expect((await ui.find({ key: 'event-detail-11' }))?.props.flexDirection).toBe('row')
    await ui.unmount()

    // The expansion is the view's, so it is still open at the other width.
    const standard = await $.ui.mount(paneAt(100))
    await standard.press({ key: 'refresh' })
    expect((await standard.find({ key: 'event-detail-11' }))?.props.flexDirection).toBe('column')
    await standard.unmount()
  })

  test('a width outside the bands draws as the nearest band', async ($, on) => {
    await openL1($, on)
    const tiny = await $.ui.mount(paneAt(10))
    await tiny.press({ key: 'refresh' })
    expect((await tiny.find({ key: 'header' }))?.props.flexDirection).toBe('column')
    await tiny.unmount()
    const huge = await $.ui.mount(paneAt(900))
    await huge.press({ key: 'refresh' })
    expect((await huge.find({ key: 'event-row-11' }))?.text).toContain('model-x')
    await huge.unmount()
  })
})

describe('the item screen: stale and failed reads', () => {
  test('a refused read keeps the last good detail, dimmed, with the age of the read it shows', async ($, on) => {
    let refuse = false
    await openL1($, on, argv => {
      const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
      if (refuse && argv.includes('L1') && verb === 'card') return refused('refused', 'the ledger is busy')
      return loopReply()(argv)
    })
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /^Review round 1\.$/ }))?.props.dimColor).toBeUndefined()
    expect(await ui.find({ key: 'stale' })).toBe(undefined)

    refuse = true
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ type: 'Text', text: /could not read L1/ }))?.props.color).toBe('error')
    expect((await ui.find({ key: 'stale' }))?.text).toMatch(/^showing the read from (now|\d+[smhd]) ago$/)
    const next = await ui.find({ type: 'Text', text: /^Review round 1\.$/ })
    expect(next?.props.dimColor).toBe(true)
    expect((await ui.find({ key: 'event-row-11' }))?.text).toContain('build r1')
    await ui.unmount()
  })

  test('a read that refuses with the ledger moving says so in each section the events feed, and the rest stands', async ($, on) => {
    await openL1($, on, loopReply(refused('moving', 'the ledger moved while reading')))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'events-failed' }))?.text).toContain('the ledger moved while reading; press r')
    for (const name of ['stop', 'decisions', 'links', 'timeline', 'spec']) expect((await ui.find({ key: `${name}-unread` }))?.text).toContain('not shown: the events could not be read')
    // The strip does not call an unread section empty.
    expect((await ui.find({ key: 'strip-timeline' }))?.props.label).toBe('Timeline ?')
    // The card's own sections stand.
    expect((await ui.find({ type: 'Text', text: /^Review round 1\.$/ }))?.text).toBe('Review round 1.')
    expect((await ui.find({ key: 'blocker-0' }))?.text).toContain('title of A1')
    await ui.unmount()
  })

  test('an event with a kind or a payload the screen does not know draws as its one-line summary, never throws', async ($, on) => {
    const log = ok({
      completeness: { events_on_item: 3, events_returned: 3, events_decayed: 0 },
      events: [
        { id: 1, kind: 'future.kind', actor: null, harness: null, model: null, recorded_at: '2026-10-30T12:00:00Z', payload: 'not an object' },
        { id: 2, kind: 'loop.done', actor: null, harness: null, model: null, recorded_at: 'garbled', payload: { intent_event_id: 'x' } },
        { id: 3, kind: 'loop.intent', actor: null, harness: null, model: null, recorded_at: '2026-10-30T12:00:00Z' },
      ],
    })
    await openL1($, on, loopReply(log))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'event-row-1' })).toBeDefined()
    expect(await ui.find({ key: 'event-row-2' })).toBeDefined()
    expect(await ui.find({ key: 'event-row-3' })).toBeDefined()
    await ui.press({ key: 'event-row-1' })
    expect(await ui.find({ key: 'event-detail-1' })).toBeDefined()
    await ui.unmount()
  })
})

describe('a view stored by an earlier version', () => {
  const stored = {
    screen: 'item', isOpen: true, loading: false, error: null, loadedAt: null, refused: [], readAt: {}, source: sourceOf(cliFrom({})), isSameRefresh: false, doctor: null,
    items: [], ready: [], decisions: [], asks: NO_ASKS, typeFilter: 'all', statusFilter: 'all', standingFilter: 'all',
    page: 0, itemId: 'L1', item: null, itemLoading: false, itemError: null, itemReadAt: null,
    siblings: [], history: [], timelineOrder: 'newest', timelineKind: 'all', openEvents: [],
    expanded: null, query: '', hits: [], searched: null, verify: null, verifying: false,
  }
  const VIEW = { plugin: 'ledger', key: 'view' } as const

  async function openWith(shape: string, $: Parameters<TestBody>[0], on: On) {
    engine(on, [], loopReply())
    // The engine's store answers the pane's read of its view with a value kept under `shape`.
    on('state.get', VIEW, async (_, e, next) => {
      const real = await next(e)
      // Until the pane writes its own view, the store holds the seeded one.
      if (real.value?.value !== undefined) return real
      return { value: { value: { shape, value: stored }, version: real.value?.version ?? 0 } } as never
    })
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    return ui
  }

  test('a value kept under the current tag is resumed on its item screen', async ($, on) => {
    const ui = await openWith('view-7', $, on)
    expect(await ui.find({ key: 'strip-now' })).toBeDefined()
    await ui.unmount()
  })

  for (const tag of ['view-4', 'view-5', 'view-6']) {
    test(`a value kept under the earlier ${tag} tag is declined: the pane opens on its default view`, async ($, on) => {
      const ui = await openWith(tag, $, on)
      expect(await ui.find({ key: 'strip-now' })).toBe(undefined)
      expect(await ui.find({ key: 'tile-ready' })).toBeDefined()
      await ui.unmount()
    })
  }
})

const SESSION_LOG = {
  completeness: { events_on_item: 7, events_returned: 7, events_decayed: 0 },
  events: [
    { ...event(1, 'item.created', { type: 'initiative', title: 'title of X1' }), session: 'sess-old' },
    { ...event(2, 'item.note', { text: 'first' }), session: 'sess-mid' },
    { ...event(3, 'item.linked', { rel: 'session', target: 'sess-linked' }) },
    { ...event(4, 'item.note', { text: 'second' }), session: 'sess-old' },
    { ...event(5, 'item.linked', { rel: 'session', target: 'has a space' }) },
    { ...event(6, 'item.note', { text: 'third' }), session: 42 },
    { ...event(7, 'item.note', { text: 'fourth' }), session: 'two words' },
  ],
}

describe('the item screen copies a resume line for each session it names', () => {
  async function open(log: Ran, copies: string[], $: Parameters<TestBody>[0], on: On, seen: string[][] = []) {
    engine(on, seen, boundedReply(log), copies)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('X1'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    return ui
  }

  test('Now lists each usable session once, the latest named first, and each copies exactly its line', async ($, on) => {
    const copies: string[] = []
    const ui = await open(ok(SESSION_LOG), copies, $, on)
    // Latest event per session: sess-linked (3) is older than sess-old (4) and newer than sess-mid (2); the unusable ones sit at 5, 6 and 7.
    const rows = (await ui.findAll({ type: 'Button' })).filter(one => (one.key ?? '').startsWith('copy-resume-session-'))
    expect(rows.length).toBe(3)
    expect(rows.map(one => one.props.label)).toEqual(['Copy resume line', 'Copy resume line', 'Copy resume line'])
    // The unusable rows come first by their event ids (7, 6, 5), so the usable ones are at positions 3, 4 and 5.
    await ui.press({ key: 'copy-resume-session-3' })
    await ui.press({ key: 'copy-resume-session-4' })
    await ui.press({ key: 'copy-resume-session-5' })
    expect(copies).toEqual(['claude --resume sess-old', 'claude --resume sess-linked', 'claude --resume sess-mid'])
    await ui.unmount()
  })

  test('a session value that cannot be resumed offers no copy and says so', async ($, on) => {
    const ui = await open(ok(SESSION_LOG), [], $, on)
    for (const index of [0, 1, 2]) {
      expect((await ui.find({ key: `session-${index}` }))?.text).toContain('session id unusable')
      expect(await ui.find({ key: `copy-resume-session-${index}` })).toBe(undefined)
    }
    expect((await ui.find({ key: 'session-3' }))?.text).toContain('sess-old')
    await ui.unmount()
  })

  test('an item with no session anywhere says no sessions recorded', async ($, on) => {
    const log = ok({ completeness: { events_on_item: 1, events_returned: 1, events_decayed: 0 }, events: [event(1, 'item.created', { type: 'initiative', title: 't' })] })
    const ui = await open(log, [], $, on)
    expect((await ui.find({ key: 'sessions-none' }))?.text).toContain('no sessions recorded')
    expect(await ui.find({ key: 'copy-resume-session-0' })).toBe(undefined)
    await ui.unmount()
  })

  test('an expanded event that records a session copies its resume line; an unusable one does not', async ($, on) => {
    const copies: string[] = []
    const ui = await open(ok(SESSION_LOG), copies, $, on)
    await ui.press({ key: 'event-row-2' })
    await ui.press({ key: 'event-row-6' })
    await ui.press({ key: 'copy-resume-event-2' })
    expect(copies).toEqual(['claude --resume sess-mid'])
    expect(await ui.find({ key: 'copy-resume-event-6' })).toBe(undefined)
    expect((await ui.find({ key: 'provenance-session-6' }))?.text).toContain('session id unusable')
    await ui.unmount()
  })

  test('a session link copies the line built from its target; an unusable target does not', async ($, on) => {
    const copies: string[] = []
    const ui = await open(ok(SESSION_LOG), copies, $, on)
    await ui.press({ key: 'copy-resume-link-3' })
    expect(copies).toEqual(['claude --resume sess-linked'])
    expect(await ui.find({ key: 'copy-resume-link-5' })).toBe(undefined)
    expect((await ui.find({ key: 'link-session-unusable-5' }))?.text).toContain('session id unusable')
    await ui.unmount()
  })

  test('an id carrying shell syntax, a leading dash, 129 characters or non-ASCII offers no copy at any sink', async ($, on) => {
    const bad = ['$(id)', '`id`', 'x;touch${IFS}/p', 'a|b', 'x&&id', 'a>b', "'q'", '"q"', '\\', '-r', 'a'.repeat(129), 'sess\u00e9']
    const events = [
      { ...event(1, 'item.created', { type: 'initiative', title: 'title of X1' }) },
      ...bad.map((value, index) => ({ ...event(index + 2, 'item.note', { text: 'n' }), session: value })),
      ...bad.map((value, index) => event(index + 2 + bad.length, 'item.linked', { rel: 'session', target: value })),
    ]
    const copies: string[] = []
    const ui = await open(ok({ completeness: { events_on_item: events.length, events_returned: events.length, events_decayed: 0 }, events }), copies, $, on)
    for (let index = 0; index < bad.length; index++) await ui.press({ key: `event-row-${index + 2}` })
    const buttons = (await ui.findAll({ type: 'Button' })).filter(one => (one.key ?? '').startsWith('copy-resume-'))
    expect(buttons.length).toBe(0)
    expect((await ui.find({ key: 'session-0' }))?.text).toContain('session id unusable')
    expect((await ui.find({ key: 'provenance-session-2' }))?.text).toContain('session id unusable')
    expect((await ui.find({ key: `link-session-unusable-${2 + bad.length}` }))?.text).toContain('session id unusable')
    expect(copies).toEqual([])
    await ui.unmount()
  })

  test('the pane runs only the read verbs while it offers resume lines', async ($, on) => {
    const seen: string[][] = []
    const ui = await open(ok(SESSION_LOG), [], $, on, seen)
    await ui.press({ key: 'copy-resume-session-3' })
    expect(seen.length).toBeGreaterThan(0)
    for (const argv of seen) expect(argv.some(word => (READ_VERBS as readonly string[]).includes(word))).toBe(true)
    expect(seen.some(argv => argv.includes('claude'))).toBe(false)
    await ui.unmount()
  })
})

describe('children under their anchor', () => {
  /** A row as a ledger with `child-of` answers it: `parent_id` and `children_open` after the usual columns. */
  function kin(id: string, status: string, updated: string, parent: string | null, childrenOpen: number, claim: string | null = null): Record<string, unknown> {
    return { ...row(id, 'ticket', status, updated, updated, claim), parent_id: parent, children_open: childrenOpen }
  }

  const FAMILY = [
    kin('P1', 'open', '2026-11-05T10:00:00Z', null, 1),
    kin('K1', 'open', '2026-11-05T09:00:00Z', 'P1', 0, null),
    kin('K2', 'closed', '2026-11-04T09:00:00Z', 'P1', 0),
    kin('K3', 'closed', '2026-11-03T09:00:00Z', 'P1', 0),
    kin('F1', 'open', '2026-11-02T10:00:00Z', null, 0),
  ]

  function familyReply(items: readonly Record<string, unknown>[]): (argv: readonly string[]) => Ran {
    return argv => {
      const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
      if (verb === 'query') return ok({ items, limit: 5000, truncated: false })
      return answer(argv)
    }
  }

  async function itemsScreen($: Parameters<TestBody>[0], on: On, items: readonly Record<string, unknown>[], seen: string[][] = []) {
    engine(on, seen, familyReply(items))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('items'))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    return ui
  }

  test('an anchor carries closed of total, its open child sits indented under it, and its closed children fold behind one line', async ($, on) => {
    const ui = await itemsScreen($, on, FAMILY)

    const keys = (await ui.findAll({ type: 'Button', text: /title of/ })).map(one => one.key)
    expect(keys).toEqual(['row-P1', 'row-K1', 'row-F1'])
    expect((await ui.find({ key: 'row-P1' }))?.text).toContain('2 of 3')
    // The open child is indented under its anchor and carries no count of its own.
    expect((await ui.find({ key: 'row-K1' }))?.text).toMatch(/ticket {7}title of K1/)
    expect((await ui.find({ key: 'row-K1' }))?.text).not.toMatch(/\d of \d/)
    // The anchor and a flat row are not indented.
    expect((await ui.find({ key: 'row-P1' }))?.text).toMatch(/ticket {5}2 of 3 title of P1/)
    expect(await ui.find({ key: 'row-K2' })).toBe(undefined)
    expect(await ui.find({ key: 'row-K3' })).toBe(undefined)
    expect((await ui.find({ key: 'fold-P1' }))?.text).toContain('and 2 closed')
    // A row with no children carries no count.
    expect((await ui.find({ key: 'row-F1' }))?.text).toMatch(/ticket {5}title of F1/)
    await ui.unmount()
  })

  test('an anchor whose children are all closed folds all of them behind one line', async ($, on) => {
    const ui = await itemsScreen($, on, [
      kin('P2', 'open', '2026-11-05T10:00:00Z', null, 0),
      kin('K4', 'closed', '2026-11-04T09:00:00Z', 'P2', 0),
      kin('K5', 'closed', '2026-11-03T09:00:00Z', 'P2', 0),
      kin('K6', 'closed', '2026-11-02T09:00:00Z', 'P2', 0),
    ])

    expect((await ui.findAll({ type: 'Button', text: /title of/ })).map(one => one.key)).toEqual(['row-P2'])
    expect((await ui.find({ key: 'row-P2' }))?.text).toContain('3 of 3')
    expect((await ui.find({ key: 'fold-P2' }))?.text).toContain('and 3 closed')
    await ui.unmount()
  })

  test('closed children are listed, not folded, when the list asks for closed items', async ($, on) => {
    const ui = await itemsScreen($, on, [
      ...FAMILY,
      kin('PC', 'closed', '2026-11-01T10:00:00Z', null, 0),
      kin('KC1', 'closed', '2026-10-31T10:00:00Z', 'PC', 0),
      kin('KC2', 'closed', '2026-10-30T10:00:00Z', 'PC', 0),
    ])
    // With every status, the closed children are folded under the closed anchor.
    expect(await ui.find({ key: 'fold-PC' })).not.toBe(undefined)
    await ui.select({ key: 'status', value: 'closed' })

    // Asking for closed items lists them, the anchor's two nested under it, with nothing folded.
    expect((await ui.findAll({ type: 'Button', text: /title of/ })).map(one => one.key)).toEqual(['row-K2', 'row-K3', 'row-PC', 'row-KC1', 'row-KC2'])
    expect(await ui.find({ key: 'fold-PC' })).toBe(undefined)
    expect((await ui.find({ key: 'row-KC1' }))?.text).toMatch(/ticket {7}title of KC1/)
    await ui.unmount()
  })

  test('a child whose anchor is not in the result renders flat, as it does today', async ($, on) => {
    const ui = await itemsScreen($, on, [
      kin('K7', 'open', '2026-11-05T10:00:00Z', 'GONE', 0),
      kin('F2', 'open', '2026-11-04T10:00:00Z', null, 0),
    ])

    expect((await ui.findAll({ type: 'Button', text: /title of/ })).map(one => one.key)).toEqual(['row-K7', 'row-F2'])
    expect((await ui.find({ key: 'row-K7' }))?.text).toMatch(/ticket {5}title of K7/)
    expect(await ui.find({ key: 'fold-GONE' })).toBe(undefined)
    await ui.unmount()
  })

  test('rows from an older ledger, without parent_id or children_open, render exactly as today', async ($, on) => {
    const plain = [
      row('A1', 'ticket', 'open', '2026-11-05T10:00:00Z'),
      row('B2', 'ticket', 'blocked', '2026-11-01T10:00:00Z'),
      row('C3', 'ticket', 'closed', '2026-11-04T10:00:00Z'),
      row('E4', 'ticket', 'claimed', '2026-11-05T09:00:00Z', '2026-11-05T09:00:00Z', 'seat-1'),
    ]
    const ui = await itemsScreen($, on, plain)

    expect((await ui.findAll({ type: 'Button', text: /title of/ })).map(one => one.key)).toEqual(['row-E4', 'row-A1', 'row-B2', 'row-C3'])
    for (const one of await ui.findAll({ type: 'Button', text: /title of/ })) {
      expect(one.text).not.toMatch(/\d of \d/)
      expect(one.text).toMatch(/(ticket|seat-1) {4,5}title of/)
    }
    expect(await ui.find({ key: 'fold-A1' })).toBe(undefined)
    await ui.unmount()
  })

  test('a malformed parent_id renders the row flat', async ($, on) => {
    const ui = await itemsScreen($, on, [
      { ...kin('P3', 'open', '2026-11-05T10:00:00Z', null, 0) },
      { ...kin('K8', 'open', '2026-11-04T10:00:00Z', null, 0), parent_id: 7 },
      { ...kin('K9', 'open', '2026-11-03T10:00:00Z', null, 0), parent_id: '' },
      { ...kin('K10', 'open', '2026-11-02T10:00:00Z', 'K10', 0) },
    ])

    expect((await ui.findAll({ type: 'Button', text: /title of/ })).map(one => one.key)).toEqual(['row-P3', 'row-K8', 'row-K9', 'row-K10'])
    await ui.unmount()
  })

  test('the detail lists every child, with the same count in its header, between Now and Decisions', async ($, on) => {
    const items = [
      ...FAMILY.map(one => (one.item_id === 'K1' ? { ...one, claim: 'seat-9', status: 'claimed' } : one)),
    ]
    const reply = (argv: readonly string[]): Ran => {
      const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
      if (verb === 'query') return ok({ items, limit: 5000, truncated: false })
      if (argv.includes('P1') && verb === 'card') return ok({ ...CARD, item_id: 'P1', title: 'title of P1' })
      if (argv.includes('P1') && verb === 'export-item') return ok(LOG)
      return answer(argv)
    }
    engine(on, [], reply)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('P1'))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })

    const header = await ui.find({ key: 'section-children' })
    expect(header?.text).toContain('Children')
    expect(header?.text).toContain('2 of 3')
    for (const id of ['K1', 'K2', 'K3']) expect((await ui.find({ key: `child-${id}` }))?.text).toContain(`title of ${id}`)
    expect((await ui.find({ key: 'child-K1' }))?.text).toContain('◆')
    expect((await ui.find({ key: 'child-K1' }))?.text).toContain('seat-9')
    expect((await ui.find({ key: 'child-K2' }))?.text).toContain('○')

    // The order of the sections in the tree: Now, Children, Decisions.
    const order = (await ui.findAll({ type: 'Box' })).map(one => one.key).filter(key => ['section-now', 'section-children', 'section-decisions'].includes(key ?? ''))
    expect(order).toEqual(['section-now', 'section-children', 'section-decisions'])

    // A child opens its own detail, which has no Children section.
    await ui.press({ key: 'child-K2' })
    expect(await ui.find({ key: 'section-children' })).toBe(undefined)
    await ui.unmount()
  })

  test('the Links section still prints the child-of row as it prints every relation', async ($, on) => {
    const log = {
      completeness: { events_on_item: 2, events_returned: 2, events_decayed: 0 },
      events: [
        stamped(1, 'item.created', { type: 'ticket', title: 'title of K1' }, '2026-11-05T09:00:00Z'),
        stamped(2, 'item.linked', { rel: 'child-of', target: 'P1' }, '2026-11-05T09:01:00Z'),
      ],
    }
    const reply = (argv: readonly string[]): Ran => {
      const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
      if (verb === 'query') return ok({ items: FAMILY, limit: 5000, truncated: false })
      if (argv.includes('K1') && verb === 'card') return ok({ ...CARD, item_id: 'K1', title: 'title of K1' })
      if (argv.includes('K1') && verb === 'export-item') return ok(log)
      return answer(argv)
    }
    engine(on, [], reply)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('K1'))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })

    expect((await ui.find({ key: 'link-2-child-of' }))?.text).toContain('child-of')
    await ui.unmount()
  })

  test('the pane still runs read verbs only while it nests children', async ($, on) => {
    const seen: string[][] = []
    const ui = await itemsScreen($, on, FAMILY, seen)
    await ui.press({ key: 'row-P1' })
    expect(seen.length).toBeGreaterThan(2)
    for (const argv of seen) expect((READ_VERBS as readonly string[]).includes(argv[2] ?? '')).toBe(true)
    await ui.unmount()
  })
})

describe('claimed items by seat', () => {
  /** A claimed row as `query` answers it, with its owner and claim label. */
  function held(id: string, title: string, owner: string, claim: string, updated: string): Record<string, unknown> {
    return { ...row(id, 'ticket', 'claimed', updated, '2026-01-01T00:00:00Z', claim), title, owner }
  }

  // Two seats: row-a1 and row-a2 held by seat-a; row-b1 claimed for seat-b by another owner, so the claim and not the
  // owner is the key; row-open never claimed.
  const SEAT_ROWS = [
    held('row-a1', 'First seat-a row', 'seat-a', 'seat-a', '2026-01-01T00:00:05Z'),
    held('row-a2', 'Second seat-a row', 'seat-a', 'seat-a', '2026-01-01T00:00:06Z'),
    held('row-b1', 'The seat-b row', 'director', 'seat-b', '2026-01-01T00:00:07Z'),
    { ...row('row-open', 'ticket', 'open', '2026-01-01T00:00:04Z'), title: 'Nobody holds this' },
  ]

  const B1_CARD = { ...CARD, item_id: 'row-b1', title: 'The seat-b row', status: 'claimed', owner: 'director', claim: 'seat-b', notes: [], links: [{ event_id: 8, rel: 'session', target: 'sess-b1' }] }
  const B1_LOG = {
    completeness: { events_on_item: 3, events_returned: 3, events_decayed: 0 },
    events: [
      { id: 3, kind: 'item.created', actor: null, harness: 'cli', model: null, session: null, recorded_at: '2026-01-01T00:00:01Z', payload: { type: 'ticket', title: 'The seat-b row' } },
      { id: 7, kind: 'item.state', actor: 'director', harness: 'cli', model: null, session: null, recorded_at: '2026-01-01T00:00:02Z', payload: { status: 'claimed', owner: 'director', claim: 'seat-b', expires_at: '2026-01-01T12:00:02Z' } },
      { id: 8, kind: 'item.linked', actor: 'seat-b', harness: 'cli', model: null, session: null, recorded_at: '2026-01-01T00:00:03Z', payload: { rel: 'session', target: 'sess-b1' } },
    ],
  }

  /** The ledger answering the seats `query` (or `items`), and row-b1's `card` and `export-item`. */
  function seatReply(items: readonly Record<string, unknown>[] | null = null): (argv: readonly string[]) => Ran {
    return argv => {
      const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
      if (verb === 'query') return ok({ items: items ?? SEAT_ROWS, limit: 5000, truncated: false })
      if (verb === 'card' && argv.includes('row-b1')) return ok(B1_CARD)
      if (verb === 'export-item' && argv.includes('row-b1')) return ok(B1_LOG)
      return answer(argv)
    }
  }

  async function seatScreen($: Parameters<TestBody>[0], on: On, items: readonly Record<string, unknown>[] | null = null, seen: string[][] = [], copies: string[] = []) {
    engine(on, seen, seatReply(items), copies)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(''))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'tab-seats' })
    return ui
  }

  async function seatRowKeys(ui: Awaited<ReturnType<typeof seatScreen>>): Promise<string[]> {
    return (await ui.findAll({ type: 'Button' })).map(one => one.key ?? '').filter(key => /^seat-(\d+|none)-/.test(key))
  }

  test('items with two claim labels render under two seat headings, each under exactly its own seat', async ($, on) => {
    const ui = await seatScreen($, on)
    expect((await ui.find({ key: 'tab-seats' }))?.props).toMatchObject({ label: 'By seat', hotkey: 'w', variant: 'primary' })
    // A heading's text is its title and its count run together; each title is its own Text, the label exactly.
    expect((await ui.find({ key: 'seat-heading-0' }))?.text).toBe('seat-a2')
    expect((await ui.find({ key: 'seat-heading-1' }))?.text).toBe('seat-b1')
    expect((await ui.findAll({ type: 'Text', text: /^seat-a$/ })).length).toBe(1)
    expect((await ui.findAll({ type: 'Text', text: /^seat-b$/ })).length).toBe(1)
    expect(await ui.find({ key: 'seat-heading-2' })).toBe(undefined)
    expect(await seatRowKeys(ui)).toEqual(['seat-0-row-a2', 'seat-0-row-a1', 'seat-1-row-b1'])
    expect((await ui.find({ key: 'seat-1-row-b1' }))?.text).toContain('The seat-b row')
    expect((await ui.find({ type: 'Text', text: /claimed items/ }))?.text).toBe('3 claimed items · 2 seats')
    await ui.unmount()
  })

  test('an unclaimed item never appears under a seat, even when its row still names a claim; it stays in Items', async ($, on) => {
    const ui = await seatScreen($, on, [...SEAT_ROWS, { ...row('row-done', 'ticket', 'closed', '2026-01-02T00:00:00Z'), claim: 'seat-a', owner: 'seat-a' }])
    const keys = await seatRowKeys(ui)
    expect(keys.some(key => key.endsWith('-row-open'))).toBe(false)
    expect(keys.some(key => key.endsWith('-row-done'))).toBe(false)
    expect(await ui.find({ key: 'seat-heading-none' })).toBe(undefined)
    await ui.press({ key: 'seats-unclaimed' })
    expect((await ui.find({ key: 'row-row-open' }))?.text).toContain('Nobody holds this')
    expect((await ui.find({ key: 'row-row-done' }))?.text).toContain('title of row-done')
    await ui.unmount()
  })

  test('a claimed item with a missing, blank or malformed claim is listed apart, never dropped and never under a seat', async ($, on) => {
    const near = [
      { ...row('n-null', 'ticket', 'claimed', '2026-01-02T00:00:01Z'), claim: null },
      { ...row('n-blank', 'ticket', 'claimed', '2026-01-02T00:00:02Z'), claim: '   ' },
      { ...row('n-number', 'ticket', 'claimed', '2026-01-02T00:00:03Z'), claim: 7 },
      { ...row('n-object', 'ticket', 'claimed', '2026-01-02T00:00:04Z'), claim: { holder: 'seat-a' } },
    ]
    const ui = await seatScreen($, on, [...SEAT_ROWS, ...near])
    expect((await ui.find({ key: 'seat-heading-none' }))?.text).toBe('Claimed, no seat label4')
    const keys = await seatRowKeys(ui)
    expect(keys.filter(key => key.startsWith('seat-none-')).sort()).toEqual(['seat-none-n-blank', 'seat-none-n-null', 'seat-none-n-number', 'seat-none-n-object'])
    expect(keys.filter(key => /^seat-\d+-n-/.test(key))).toEqual([])
    expect(await seatRowKeys(ui)).toContain('seat-0-row-a1')
    await ui.unmount()
  })

  test('a seat row opens its item, whose session link renders the resume affordance and copies exactly its line', async ($, on) => {
    const copies: string[] = []
    const ui = await seatScreen($, on, null, [], copies)
    await ui.press({ key: 'seat-1-row-b1' })
    expect((await ui.find({ key: 'claim' }))?.text).toContain('claimed by seat-b')
    const resume = await ui.find({ key: 'copy-resume-link-8' })
    expect(resume?.props.label).toBe('Copy resume line')
    await ui.press({ key: 'copy-resume-link-8' })
    expect(copies).toEqual(['claude --resume sess-b1'])
    await ui.unmount()
  })

  test('an item opened from a seat row has the Ticket section only when it has ticket frames', async ($, on) => {
    const captured = { exitCode: 0, stdout: LEDGER_0_1_18_TICKET_EXPORT_STDOUT, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
    const reply = (argv: readonly string[]): Ran => {
      const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word))
      if (verb === 'export-item' && argv.includes('row-b1')) return captured
      if (verb === 'card' && argv.includes('row-a1')) return ok({ ...B1_CARD, item_id: 'row-a1', claim: 'seat-a' })
      if (verb === 'export-item' && argv.includes('row-a1')) return ok(B1_LOG)
      return seatReply()(argv)
    }
    engine(on, [], reply)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(''))
    const ui = await $.ui.mount(paneAt(160))
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'tab-seats' })
    await ui.press({ key: 'seat-1-row-b1' })
    expect((await ui.find({ key: 'strip-ticket' }))?.props).toMatchObject({ label: 'Ticket 12', hotkey: 'g' })
    expect((await ui.find({ key: 'ticket-go-4' }))?.text).toBe('plan go · plan r1 · the person: "Go" #4')
    await ui.press({ key: 'tab-seats' })
    await ui.press({ key: 'seat-0-row-a1' })
    expect(await ui.find({ key: 'strip-spec' })).toBeDefined()
    expect(await ui.find({ key: 'strip-ticket' })).toBe(undefined)
    expect(await ui.find({ key: 'section-ticket' })).toBe(undefined)
    await ui.unmount()
  })

  test('/ledger seats opens straight to the seats, and nothing is claimed says so', async ($, on) => {
    engine(on, [], seatReply([row('O1', 'ticket', 'open', '2026-01-02T00:00:00Z')]))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command('seats'))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'tab-seats' }))?.props.variant).toBe('primary')
    expect((await ui.find({ type: 'Text', text: /Nothing is claimed\./ }))?.text).toBe('Nothing is claimed.')
    expect(await seatRowKeys(ui)).toEqual([])
    await ui.unmount()
  })

  test('the pane runs only read verbs while it groups by seat and opens a seat row', async ($, on) => {
    const seen: string[][] = []
    const ui = await seatScreen($, on, null, seen)
    await ui.press({ key: 'seat-0-row-a1' })
    await ui.press({ key: 'tab-seats' })
    await ui.press({ key: 'seat-1-row-b1' })
    expect(seen.length).toBeGreaterThan(4)
    for (const argv of seen) {
      expect(argv[0]).toBe('ledger')
      expect((READ_VERBS as readonly string[]).includes(argv[2] ?? '')).toBe(true)
      for (const write of ['new', 'note', 'state', 'claim', 'link', 'elect', 'append', 'restore']) expect(argv).not.toContain(write)
    }
    await ui.unmount()
  })
})

/* The Documents section on the item screen, against a real ledger 0.1.20 export of an item with two documents. */

describe('the item screen: Documents', () => {
  const DOCS_EXPORT: Ran = { exitCode: 0, stdout: LEDGER_0_1_20_DOCUMENTS_EXPORT_ITEM_STDOUT, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
  const DOCS_RAW = (JSON.parse(LEDGER_0_1_20_DOCUMENTS_EXPORT_ITEM_STDOUT) as { data: { events: { id: number; kind: string; payload: Record<string, unknown> }[] } }).data.events.filter(one => one.kind === 'doc.attached')
  const DOCS_B64 = DOCS_RAW.map(one => String(one.payload.content_b64))
  const DOCS_SHA = DOCS_RAW.map(one => String(one.payload.sha256))
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

  /** The test's own base64 decoder (the fixture's documents are ASCII text), to know which bytes must never be drawn. */
  function decode(b64: string): string {
    let bits = 0
    let value = 0
    let out = ''
    for (const ch of b64.replace(/=+$/, '')) {
      value = ((value << 6) | B64.indexOf(ch)) & 0xffffff
      bits += 6
      if (bits >= 8) {
        bits -= 8
        out += String.fromCharCode((value >> bits) & 0xff)
      }
    }
    return out
  }

  /** The non-empty lines the captured documents' bytes decode to. */
  const DOCS_DECODED = DOCS_B64.flatMap(b64 =>
    decode(b64)
      .split('\n')
      .map(line => line.trim())
      .filter(line => line !== ''),
  )

  test('the strip carries Documents on m, and the section lists both captured documents newest first, the override marked on the receipt only', async ($, on) => {
    await openL1($, on, loopReply(DOCS_EXPORT))
    const ui = await $.ui.mount(paneAt(160))
    await ui.press({ key: 'refresh' })
    expect(DOCS_DECODED[0]).toBe('# The brief')
    expect((await ui.find({ key: 'strip-documents' }))?.props).toMatchObject({ label: 'Documents 2', hotkey: 'm' })
    expect((await ui.find({ key: 'section-documents' }))?.text).toContain('Documents')
    const receipt = (await ui.find({ key: 'document-3' }))?.text ?? ''
    const brief = (await ui.find({ key: 'document-2' }))?.text ?? ''
    // A row is a Box of Texts (line, marker, event id), which read back joined without the gap between them.
    expect(receipt).toMatch(/^review-receipt · review-receipt · application\/octet-stream · 35 bytes · ff2a34781a28 · \w+ \d+ \d\d:\d\d · seat-a\/clicredential override#3$/)
    expect(brief).toMatch(/^The brief · brief · text\/markdown · 42 bytes · d82b5d187c28 · \w+ \d+ \d\d:\d\d · seat-a\/cli#2$/)
    // The marker is one Text, in the warning colour, on the receipt's row alone.
    const markers = await ui.findAll({ type: 'Text', text: /^credential override$/ })
    expect(markers).toHaveLength(1)
    expect(markers[0]?.props.color).toBe('warning')
    expect(brief).not.toContain('credential override')
    // Newest first, and only the short digest: the whole sha256 is never in the section.
    const section = (await ui.find({ key: 'documents' }))?.text ?? ''
    expect(section.indexOf(receipt)).toBeGreaterThan(-1)
    expect(section.indexOf(receipt)).toBeLessThan(section.indexOf(brief))
    for (const sha of DOCS_SHA) expect(section).not.toContain(sha)
    await ui.unmount()
  })

  test('an item with no documents shows the en dash count and no document rows', async ($, on) => {
    await openL1($, on)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'strip-documents' }))?.props).toMatchObject({ label: 'Documents –', hotkey: 'm' })
    expect((await ui.find({ key: 'section-documents' }))?.text).toContain('–')
    expect((await ui.find({ key: 'documents-none' }))?.text).toBe('no documents attached')
    expect((await ui.findAll({ type: 'Box' })).filter(one => (one.key ?? '').startsWith('document-'))).toEqual([])
    await ui.unmount()
  })

  test('a document missing a field draws it as an en dash; an unreadable one is a row naming its event id; the rest of the screen stands', async ($, on) => {
    const log = loopLog([
      stamped(20, 'doc.attached', { role: 'brief', mime: 'text/plain', sha256: 'cd'.repeat(32), content_b64: 'YWJj' }, '2026-10-30T13:00:00Z'),
      stamped(21, 'doc.attached', { role: 'retro', title: 'Retro', size: 5, mime: 'text/plain', sha256: 'NOT-HEX', content_b64: 'YWJj' }, '2026-10-30T13:01:00Z'),
      stamped(22, 'doc.attached', 'not an object' as never, '2026-10-30T13:02:00Z'),
      stamped(23, 'doc.attachment', { role: 'brief', sha256: 'cd'.repeat(32), size: 1, mime: 'text/plain', content_b64: 'YWJj' }, '2026-10-30T13:03:00Z'),
    ])
    await openL1($, on, loopReply(log))
    const ui = await $.ui.mount(paneAt(160))
    await ui.press({ key: 'refresh' })
    expect((await ui.find({ key: 'strip-documents' }))?.props.label).toBe('Documents 3')
    expect((await ui.find({ key: 'document-20' }))?.text).toMatch(/^brief · brief · text\/plain · – · cdcdcdcdcdcd · /)
    const unreadable = (await ui.find({ key: 'document-21' }))?.text
    expect(unreadable).toBe('unreadable document event 21: its sha256 is not 64 lowercase hex characters#21')
    // The same words are the event's timeline line; the section's own row draws them in the warning colour.
    const colours = (await ui.findAll({ type: 'Text', text: /^unreadable document event 21: / })).map(one => one.props.color)
    expect(colours).toContain('warning')
    expect((await ui.find({ key: 'document-22' }))?.text).toMatch(/^unreadable document event 22: /)
    // A kind the section does not read makes no row.
    expect(await ui.find({ key: 'document-23' })).toBe(undefined)
    expect(await ui.find({ key: 'spec-section' })).toBeDefined()
    expect((await ui.find({ key: 'strip-timeline' }))?.props.label).toBe('Timeline 13')
    await ui.unmount()
  })

  test('neither the encoded nor the decoded bytes of a document are drawn or copied, with every timeline row expanded, at every width', async ($, on) => {
    const copies: string[] = []
    await openL1($, on, loopReply(DOCS_EXPORT), copies)
    let first = true
    for (const width of [160, 100, 60]) {
      const ui = await $.ui.mount(paneAt(width))
      await ui.press({ key: 'refresh' })
      // The expansion is kept in the view, so the rows stay open on the later mounts.
      if (first) for (const id of [1, 2, 3]) await ui.press({ key: `event-row-${id}` })
      first = false
      for (const id of [1, 2, 3]) expect(await ui.find({ key: `event-detail-${id}` })).toBeDefined()
      const codes = (await ui.findAll({ type: 'Code' })).map(one => String(one.props.source))
      expect(codes.some(source => source.includes('"content_b64": "(not shown: 42 bytes)"'))).toBe(true)
      expect(codes.some(source => source.includes('"content_b64": "(not shown: 35 bytes)"'))).toBe(true)
      for (const button of await ui.findAll({ type: 'Button' })) {
        if (String(button.props.label ?? '').startsWith('Copy')) await ui.press({ key: button.key ?? '' })
      }
      // Every string the pane draws or offers: each Text, Code source, Button and Link label, Link target, Markdown text, and every copy.
      const drawn: string[] = [...copies]
      for (const one of await ui.findAll({ type: 'Text' })) drawn.push(one.text)
      for (const one of await ui.findAll({ type: 'Code' })) drawn.push(String(one.props.source))
      for (const one of await ui.findAll({ type: 'Button' })) drawn.push(String(one.props.label ?? ''), one.text)
      for (const one of await ui.findAll({ type: 'Link' })) drawn.push(String(one.props.label ?? ''), String(one.props.href ?? ''))
      for (const one of await ui.findAll({ type: 'Markdown' })) drawn.push(String(one.props.text ?? ''))
      expect(drawn.length).toBeGreaterThan(20)
      for (const text of drawn) {
        for (const b64 of DOCS_B64) expect(text).not.toContain(b64.slice(0, 12))
        for (const line of DOCS_DECODED) expect(text).not.toContain(line)
      }
      await ui.unmount()
    }
    expect(copies).toContain('L1')
  })

  test('the pane runs only the read verbs while it draws the Documents section', async ($, on) => {
    const seen: string[][] = []
    await openL1($, on, loopReply(DOCS_EXPORT), [], seen)
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'document-3' })).toBeDefined()
    expect(seen.some(argv => argv.includes('export-item'))).toBe(true)
    for (const argv of seen) {
      expect(argv[1]).toBe('--json')
      expect((READ_VERBS as readonly string[]).includes(argv[2] ?? '')).toBe(true)
      expect(argv).not.toContain('doc')
    }
    await ui.unmount()
  })
})

describe('Home: the search index as information, and the claims that need letting go', () => {
  const DOCTOR = { path: '/db/home.db', schema_version: 9, search: { status: 'current', new_events: 0 }, expired_claims: { status: 'ok', items: [] } }

  async function homeWith($: Parameters<TestBody>[0], on: On, doctor: Record<string, unknown>, seen: string[][] = []) {
    engine(on, seen, argv => (argv.includes('doctor') ? ok(doctor) : answer(argv)))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(''))
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'refresh' })
    return ui
  }

  test('a stale index is dim information with a hint naming doctor\'s reasons, not a warning colour', async ($, on) => {
    const reasons = ['1 source(s) added: /r/a.md', '2 source(s) changed: /r/b.md']
    const ui = await homeWith($, on, { ...DOCTOR, search: { status: 'stale', severity: 'info', reasons, new_events: 0 } })
    const status = await ui.find({ type: 'Text', text: /^● stale/ })
    expect(status?.text).toBe('● stale')
    expect(status?.props.dimColor).toBe(true)
    expect(status?.props.color).toBe(undefined)
    const hint = await ui.find({ type: 'Text', text: /the next search brings it up to date/ })
    expect(hint?.props.dimColor).toBe(true)
    expect(hint?.text).toContain('1 source(s) added: /r/a.md')
    expect(hint?.text).toContain('2 source(s) changed: /r/b.md')
    await ui.unmount()
  })

  test('a stale index from a ledger that names no reasons still says sources were added or changed', async ($, on) => {
    const ui = await homeWith($, on, { ...DOCTOR, search: { status: 'stale', new_events: 0 } })
    const status = await ui.find({ type: 'Text', text: /^● stale/ })
    expect(status?.props.dimColor).toBe(true)
    expect(status?.props.color).toBe(undefined)
    expect((await ui.find({ type: 'Text', text: /sources added or changed/ }))?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  test('a behind index keeps its count in the status and is dim with a hint', async ($, on) => {
    const ui = await homeWith($, on, { ...DOCTOR, search: { status: 'behind', severity: 'info', reasons: [], new_events: 1234 } })
    const status = await ui.find({ type: 'Text', text: /^● behind/ })
    expect(status?.text).toBe('● behind by 1,234 events')
    expect(status?.props.dimColor).toBe(true)
    expect(status?.props.color).toBe(undefined)
    expect((await ui.find({ type: 'Text', text: /new events since the index was built/ }))?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  test('a current index stays green with no hint', async ($, on) => {
    const ui = await homeWith($, on, DOCTOR)
    const status = await ui.find({ type: 'Text', text: /^● current/ })
    expect(status?.props.color).toBe('success')
    expect(status?.props.dimColor).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /the next search/ })).toBe(undefined)
    await ui.unmount()
  })

  test('an index that cannot be built where it is stays a warning, with no information hint', async ($, on) => {
    const ui = await homeWith($, on, { ...DOCTOR, search: { status: 'unknown', severity: 'warn', reasons: ['refusing to use search.db inside a git work tree'], new_events: 0 } })
    const status = await ui.find({ type: 'Text', text: /^● unknown/ })
    expect(status?.props.color).toBe('warning')
    expect(status?.props.dimColor).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /the next search/ })).toBe(undefined)
    await ui.unmount()
  })

  test('expired claims are listed on Home, each with its release command as plain text', async ($, on) => {
    const items = [
      { item_id: 'A1', holder: 'seat-9', expires_at: '2026-11-05T00:00:00Z' },
      { item_id: 'rm-SL33', holder: 'seat-8', expires_at: '2026-11-06T00:00:00Z' },
    ]
    const ui = await homeWith($, on, { ...DOCTOR, expired_claims: { status: 'expired', items } })
    expect((await ui.find({ key: 'expired-claims-header' }))?.text).toContain('Expired claims')
    expect(await ui.find({ type: 'Text', text: /^ledger --db \/db\/home\.db state A1 --status open$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^ledger --db \/db\/home\.db state rm-SL33 --status open$/ })).toBeDefined()
    // A row is the item id, how long ago the lease ended, then the command.
    expect((await ui.find({ key: 'expired-A1' }))?.text).toMatch(/A1[\s\S]*lease ended [\s\S]*ledger --db \/db\/home\.db state A1 --status open/)
    expect((await ui.find({ type: 'Text', text: /^lease ended \d+[a-z]+ ago$/ }))?.props.dimColor).toBe(true)
    // The tile that opens Needs you is still there, and no stale section is drawn without the key.
    expect(await ui.find({ key: 'tile-expired' })).toBeDefined()
    expect(await ui.find({ key: 'stale-claims' })).toBe(undefined)
    await ui.unmount()
  })

  test('an id that is not a plain word gets no command line', async ($, on) => {
    const items = [{ item_id: 'a b; echo hi', holder: 'seat-9', expires_at: '2026-11-05T00:00:00Z' }]
    const ui = await homeWith($, on, { ...DOCTOR, expired_claims: { status: 'expired', items } })
    expect(await ui.find({ type: 'Text', text: /no command shown/ })).toBeDefined()
    expect(await ui.findAll({ type: 'Text', text: /ledger state/ })).toEqual([])
    await ui.unmount()
  })

  test('with no database path known there is no command line, not one that would fall back to LEDGER_DB', async ($, on) => {
    const items = [{ item_id: 'A1', holder: 'seat-9', expires_at: '2026-11-05T00:00:00Z' }]
    const { path: _path, ...noPath } = DOCTOR
    const ui = await homeWith($, on, { ...noPath, expired_claims: { status: 'expired', items } })
    expect((await ui.find({ key: 'expired-A1' }))?.text).toContain('A1')
    expect(await ui.find({ type: 'Text', text: /no command shown: the database path is not known/ })).toBeDefined()
    expect(await ui.findAll({ type: 'Text', text: /state A1/ })).toEqual([])
    await ui.unmount()
  })

  test('the printed release command is the pane\'s own invocation: its configured words, folder and database', () => {
    const doctor = { path: '/data/my notes/home.db', schemaVersion: 9, search: { status: 'current', behind: 0 }, expiredClaims: [{ itemId: 'A1', holder: 'h', expiresAt: '2026-11-05T00:00:00Z' }] }
    const view: View = {
      screen: 'home',
      isOpen: true,
      loading: false,
      error: null,
      loadedAt: null,
      refused: [],
      readAt: {},
      source: null,
      isSameRefresh: false,
      doctor,
      items: [],
      ready: [],
      decisions: [],
      asks: NO_ASKS,
      typeFilter: 'all',
      statusFilter: 'all',
      standingFilter: 'all',
      page: 0,
      itemId: null,
      item: null,
      itemLoading: false,
      itemError: null,
      itemReadAt: null,
      siblings: [],
      history: [],
      timelineOrder: 'newest',
      timelineKind: 'all',
      openEvents: [],
      openSpecs: [],
      expanded: null,
      query: '',
      hits: [],
      searched: null,
      verify: null,
      verifying: false,
    }
    const act = new Proxy({}, { get: () => () => undefined }) as Act
    const cli = cliFrom({ command: 'python3 -m ledger', folder: '/my lib', db: '/opt/other.db' })
    const found = nodes(draw(FAKE, view, act, { width: 100, rows: 30, now: Date.parse('2026-11-18T12:00:00Z'), offset: 0, cli }))
    const words = (one: Node): string => ([] as unknown[]).concat(one.props.children).join('')
    const printed = found.filter(one => one.type === 'Text' && /state A1/.test(words(one))).map(words)
    expect(printed).toEqual(["cd -- '/my lib' && python3 -m ledger --db '/data/my notes/home.db' state A1 --status open"])
  })

  test('at 80 columns the search hint keeps its explanation when a reason holds a long path', async ($, on) => {
    const reasons = ['2 source(s) changed: /Users/someone/work/a/very/long/path/to/the/notes/folder/that/goes/on/and/on/file.md']
    engine(on, [], argv => (argv.includes('doctor') ? ok({ ...DOCTOR, search: { status: 'stale', severity: 'info', reasons, new_events: 0 } }) : answer(argv)))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(''))
    const ui = await $.ui.mount(paneAt(80))
    await ui.press({ key: 'refresh' })
    const hint = await ui.find({ type: 'Text', text: /the next search brings it up to date/ })
    expect(hint?.text.endsWith('; the next search brings it up to date')).toBe(true)
    expect(hint?.text).toContain('2 source(s) changed: /Users/')
    expect(Array.from(hint?.text ?? '').length).toBeLessThanOrEqual(78)
    await ui.unmount()
  })

  test('stale claims are listed when doctor carries the key, in the same grammar', async ($, on) => {
    const items = [{ item_id: 'S1', holder: 'seat-3', claimed_at: '2026-11-01T00:00:00Z', age_seconds: 1_555_200 }]
    const ui = await homeWith($, on, { ...DOCTOR, stale_claims: { status: 'ok', items } })
    expect((await ui.find({ key: 'stale-claims-header' }))?.text).toContain('Stale claims')
    expect(await ui.find({ type: 'Text', text: /^ledger --db \/db\/home\.db state S1 --status open$/ })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^claimed \d+[a-z]+ ago, no lease$/ }))?.props.dimColor).toBe(true)
    expect((await ui.find({ key: 'stale-S1' }))?.text).toMatch(/S1[\s\S]*claimed [\s\S]*ledger --db \/db\/home\.db state S1 --status open/)
    // No expired claims here, so no expired section.
    expect(await ui.find({ key: 'expired-claims' })).toBe(undefined)
    await ui.unmount()
  })

  for (const [name, stale] of [
    ['no key', undefined],
    ['a string', 'nope'],
    ['an object with no list', { items: 'x' }],
    ['an empty list', { status: 'ok', items: [] }],
    ['a list of non-rows', [1, null, 'a']],
  ] as const) {
    test(`stale claims as ${name}: Home draws the rest and no claims section`, async ($, on) => {
      const ui = await homeWith($, on, { ...DOCTOR, ...(stale === undefined ? {} : { stale_claims: stale }) })
      expect((await ui.find({ key: 'tile-ready' }))?.text).toBe('1 ready')
      expect(await ui.find({ key: 'stale-claims' })).toBe(undefined)
      expect(await ui.find({ key: 'expired-claims' })).toBe(undefined)
      expect(await ui.findAll({ type: 'Text', text: /Stale claims/ })).toEqual([])
      await ui.unmount()
    })
  }

  test('a long list is cut to ten rows and says how many more there are', async ($, on) => {
    const items = Array.from({ length: 13 }, (_, i) => ({ item_id: `S${i + 1}`, holder: 'seat-3', claimed_at: '2026-11-01T00:00:00Z' }))
    const ui = await homeWith($, on, { ...DOCTOR, stale_claims: { status: 'ok', items } })
    expect((await ui.find({ key: 'stale-claims-header' }))?.text).toContain('13')
    expect(await ui.find({ key: 'stale-S10' })).toBeDefined()
    expect(await ui.find({ key: 'stale-S11' })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /^and 3 more/ })).toBeDefined()
    await ui.unmount()
  })

  test('the claims lists add no button and run no verb: only the read verbs, never a state write or an index', async ($, on) => {
    const seen: string[][] = []
    const doctor = {
      ...DOCTOR,
      search: { status: 'stale', severity: 'info', reasons: ['1 source(s) added: /r/a.md'], new_events: 0 },
      expired_claims: { status: 'expired', items: [{ item_id: 'A1', holder: 'seat-9', expires_at: '2026-11-05T00:00:00Z' }] },
      stale_claims: { status: 'ok', items: [{ item_id: 'S1', holder: 'seat-3', claimed_at: '2026-11-01T00:00:00Z' }] },
    }
    const ui = await homeWith($, on, doctor, seen)
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'tab-home' })
    expect(await ui.find({ key: 'expired-A1' })).toBeDefined()
    expect(await ui.find({ key: 'stale-S1' })).toBeDefined()
    // The command is text, never a button, and no row of a claims list is pressable.
    expect(await ui.findAll({ type: 'Button', text: /ledger state/ })).toEqual([])
    expect(await ui.findAll({ type: 'Button', text: /A1|S1/ })).toEqual([])
    expect(seen.length).toBeGreaterThan(4)
    for (const argv of seen) {
      expect(argv[0]).toBe('ledger')
      expect(argv[1]).toBe('--json')
      expect((READ_VERBS as readonly string[]).includes(argv[2] ?? '')).toBe(true)
      for (const write of ['new', 'note', 'state', 'claim', 'elect', 'append', 'restore', 'index']) expect(argv).not.toContain(write)
    }
    await ui.unmount()
  })
})

type Verb = (typeof READ_VERBS)[number]

/** A pane opened on `args`, over a ledger in which `reply` answers first and `answer` the rest. */
async function openOver($: Parameters<TestBody>[0], on: On, args: string, reply: (verb: Verb) => Ran | Promise<Ran> | undefined, columns = 100, surface: 'terminal' | 'desktop' = 'terminal') {
  engine(on, [], argv => {
    const verb = argv.find(word => (READ_VERBS as readonly string[]).includes(word)) as Verb
    return reply(verb) ?? answer(argv)
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run(command(args))
  const ui = await $.ui.mount({ ...paneAt(columns), surface })
  await ui.press({ key: 'refresh' })
  return ui
}

describe('a read the ledger refuses never empties a list another read filled', () => {
  const LOCKED = refused('refused', 'database is locked')

  for (const surface of ['terminal', 'desktop'] as const) {
    test(`doctor refused from the first open: Needs you keeps its lists and a notice says what is not shown, on ${surface}`, async ($, on) => {
      const ui = await openOver($, on, 'needs', verb => (verb === 'doctor' ? LOCKED : undefined), 100, surface)
      expect((await ui.findAll({ type: 'Button', text: /title of/ })).map(one => one.key)).toEqual(['decision-D1', 'decision-D2', 'blocked-B2', 'claimed-E4'])
      const notice = await ui.find({ key: 'refused-notice' })
      expect(notice?.text).toContain('could not read doctor: database is locked')
      expect(notice?.text).toContain('not shown: the database line, the search index, the expired and stale claims')
      expect((await ui.find({ type: 'Text', text: /^could not read doctor/ }))?.props.color).toBe('error')
      // With no word from doctor the pane does not say that no lease has ended.
      expect(await ui.find({ type: 'Text', text: /No claim has outlived/ })).toBe(undefined)
      expect((await ui.find({ type: 'Text', text: /^Not known: doctor/ }))?.text).toBe('Not known: doctor could not be read. A claim above may have ended.')
      // Home draws the items too.
      await ui.press({ key: 'tab-home' })
      expect((await ui.find({ key: 'tile-ready' }))?.text).toBe('1 ready')
      expect((await ui.find({ key: 'tile-decisions' }))?.text).toBe('2 open decisions')
      await ui.unmount()
    })
  }

  // The list each read fills, by a row of it, and the screen that draws the row.
  const ROWS = { query: ['items', 'row-A1'], ready: ['ready', 'row-A1'], decisions: ['decisions', 'decision-row-21587'], doctor: ['needs', 'expired-Z9'] } as const
  const EXPIRED = ok({ path: '/db/home.db', schema_version: 9, search: { status: 'current', new_events: 0 }, expired_claims: { status: 'ok', items: [{ item_id: 'Z9', holder: 'seat-9', expires_at: '2026-11-05T00:00:00Z' }] } })
  for (const broken of ['doctor', 'query', 'ready', 'decisions'] as const) {
    for (const [how, bad] of [
      ['refused', LOCKED],
      ['answered with no output', { ...LOCKED, stdout: '' }],
      ['answered in another shape', ok(broken === 'doctor' ? ['x'] : { items: 'x', decisions: 7 })],
      ['answered with nothing in it', ok(null)],
    ] as const) {
      test(`${broken} ${how} after a good read: every list stands, with a notice that names ${broken}`, async ($, on) => {
        let isBroken = false
        const ui = await openOver($, on, '', verb => (isBroken && verb === broken ? bad : verb === 'doctor' ? EXPIRED : undefined))
        expect(await ui.find({ key: 'refused-notice' })).toBe(undefined)
        isBroken = true
        await ui.press({ key: 'refresh' })
        const notice = await ui.find({ key: 'refused-notice' })
        expect(notice?.text).toContain(`could not read ${broken}: `)
        expect(notice?.text).toMatch(/from the read (just now|\d+m ago): the /)
        for (const [screen, key] of Object.values(ROWS)) {
          await $.command.run(command(screen))
          expect(await ui.find({ key })).toBeDefined()
        }
        // The next good read takes the notice away.
        isBroken = false
        await ui.press({ key: 'refresh' })
        expect(await ui.find({ key: 'refused-notice' })).toBe(undefined)
        await ui.unmount()
      })
    }
  }

  test('a read that found no rows is an answer: the list empties and there is no notice', async ($, on) => {
    let isEmpty = false
    const ui = await openOver($, on, 'decisions', verb => (isEmpty && verb === 'decisions' ? refused('empty', 'no matching rows') : undefined))
    expect(await ui.find({ key: 'decision-row-21587' })).toBeDefined()
    isEmpty = true
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'decision-row-21587' })).toBe(undefined)
    expect((await ui.find({ type: 'Text', text: /^No decision records yet/ }))?.text).toBe('No decision records yet.')
    expect(await ui.find({ key: 'refused-notice' })).toBe(undefined)
    await ui.unmount()
  })

  test('doctor refused over a missing file while the lists answer is a notice, not the quick start', async ($, on) => {
    const ui = await openOver($, on, 'items', verb => (verb === 'doctor' ? refused('refused', 'no such file: search.db') : undefined))
    expect(await ui.find({ type: 'Text', text: /No ledger database yet/ })).toBe(undefined)
    expect((await ui.find({ key: 'refused-notice' }))?.text).toContain('could not read doctor: no such file: search.db')
    expect(await ui.find({ key: 'row-A1' })).toBeDefined()
    await ui.unmount()
  })

  test('query refused from the first open: no screen says there is nothing', async ($, on) => {
    const ui = await openOver($, on, 'needs', verb => (verb === 'query' ? LOCKED : undefined))
    expect(await ui.findAll({ type: 'Text', text: /^Nothing/ })).toEqual([])
    expect((await ui.findAll({ type: 'Text', text: /^Not known: the items could not be read\.$/ })).length).toBe(3)
    await ui.press({ key: 'tab-seats' })
    expect(await ui.findAll({ type: 'Text', text: /^Nothing/ })).toEqual([])
    await ui.press({ key: 'tab-items' })
    expect(await ui.find({ type: 'Text', text: /No items match/ })).toBe(undefined)
    await ui.press({ key: 'tab-home' })
    expect((await ui.find({ key: 'tile-claimed' }))?.text).toBe('– claimed')
    // Nor that no item was touched for thirty days.
    expect(await ui.find({ type: 'Text', text: /^peak / })).toBe(undefined)
    expect(await ui.find({ type: 'Text', text: /no items yet/ })).toBe(undefined)
    await ui.unmount()
  })

  test('all five refused for one reason: one line names them, and Home draws no page of zeros', async ($, on) => {
    const ui = await openOver($, on, '', () => LOCKED)
    expect((await ui.findAll({ type: 'Text', text: /^could not read/ })).map(one => one.text)).toEqual(['could not read doctor, query, ready, decisions, questions: database is locked'])
    expect(await ui.find({ key: 'tile-ready' })).toBe(undefined)
    await ui.unmount()
  })

  test('doctor answering that it could not read the leases is not "no claim has ended"', async ($, on) => {
    const doctor = ok({ path: '/db/home.db', schema_version: 9, search: { status: 'current' }, expired_claims: { status: 'unknown', items: [], reason: 'OperationalError: no such table: v_leases' } })
    const ui = await openOver($, on, 'needs', verb => (verb === 'doctor' ? doctor : undefined))
    expect(await ui.find({ type: 'Text', text: /No claim has outlived/ })).toBe(undefined)
    expect((await ui.find({ type: 'Text', text: /^Not known: OperationalError/ }))?.text).toContain('no such table: v_leases')
    await ui.press({ key: 'tab-home' })
    expect((await ui.find({ key: 'expired-unread' }))?.text).toContain('Expired claims not known: OperationalError')
    await ui.unmount()
  })
})

describe('claimed names one set on every screen: the claims still held, never one whose lease has ended', () => {
  // As a ledger before 0.7.0 answers: `query` calls all forty claimed, and only doctor lists K1 to K3 as expired.
  const claims = Array.from({ length: 40 }, (_, i) => row(`K${i + 1}`, 'ticket', 'claimed', '2026-11-05T09:00:00Z', '2026-11-05T09:00:00Z', `seat-${(i % 2) + 1}`))
  const ended = ['K1', 'K2', 'K3'].map(item_id => ({ item_id, holder: 'seat-1', expires_at: '2026-11-05T10:00:00Z' }))
  const older = (verb: Verb): Ran | undefined => {
    if (verb === 'query') return ok({ items: claims, limit: 5000, truncated: false })
    if (verb === 'doctor') return ok({ path: '/db/home.db', schema_version: 9, search: { status: 'current' }, expired_claims: { status: 'ok', items: ended } })
    return undefined
  }

  test('the Claimed block, its "and N more in Items" and the list that opens count the 37 held claims, not the 3 ended ones', async ($, on) => {
    const ui = await openOver($, on, 'needs', older)
    const drawn = (await ui.findAll({ type: 'Button', text: /title of K/ })).length
    const more = await ui.find({ key: 'claimed-more' })
    const left = Number(/^and (\d+) more in Items$/.exec(more?.text ?? '')?.[1])
    expect(drawn + left).toBe(37)
    expect((await ui.findAll({ type: 'Button', text: /lease ended/ })).map(one => one.key)).toEqual(['expired-K1', 'expired-K2', 'expired-K3'])

    await ui.press({ key: 'claimed-more' })
    expect((await ui.find({ key: 'status' }))?.props.value).toBe('claimed')
    expect((await ui.find({ type: 'Text', text: /^\d+ items/ }))?.text).toMatch(/^37 items/)
    // An ended claim is not lost: it reads open, as ledger 0.7.0 reports it.
    await ui.select({ key: 'status', value: 'open' })
    expect((await ui.findAll({ type: 'Button', text: /title of K/ })).map(one => one.key)).toEqual(['row-K1', 'row-K2', 'row-K3'])
    await ui.unmount()
  })

  test('Home\'s claimed tile and By seat count the same 37', async ($, on) => {
    const ui = await openOver($, on, '', older)
    expect((await ui.find({ key: 'tile-claimed' }))?.text).toBe('37 claimed')
    await ui.press({ key: 'tab-seats' })
    expect((await ui.find({ type: 'Text', text: /claimed items/ }))?.text).toBe('37 claimed items · 2 seats')
    await ui.unmount()
  })

  /** What each screen counts as claimed: Home's tile, the Claimed block with its remainder, Items under the filter, By seat. */
  async function counts(ui: Awaited<ReturnType<typeof openOver>>): Promise<number[]> {
    const first = async (query: { type?: string; key?: string; text?: RegExp }): Promise<number> => Number(/\d+/.exec((await ui.find(query))?.text ?? '')?.[0] ?? 0)
    await ui.press({ key: 'tab-home' })
    const tile = await first({ key: 'tile-claimed' })
    await ui.press({ key: 'tab-needs' })
    const block = (await ui.findAll({ type: 'Button', text: /title of K/ })).length + (await first({ key: 'claimed-more' }))
    await ui.press({ key: 'tab-items' })
    await ui.select({ key: 'status', value: 'claimed' })
    const list = await first({ type: 'Text', text: /^\d+ items?/ })
    await ui.press({ key: 'tab-seats' })
    const seats = await first({ type: 'Text', text: /claimed items?/ })
    return [tile, block, list, seats]
  }

  test('a claim made since doctor last answered shows as claimed on every screen: its old word about the lease is not used', async ($, on) => {
    let isLater = false
    const ui = await openOver($, on, '', verb => {
      if (!isLater) return older(verb)
      // K1 to K3 are claimed again, by another seat, and doctor is refused.
      if (verb === 'doctor') return refused('refused', 'database is locked')
      return verb === 'query' ? ok({ items: claims.map(one => (['K1', 'K2', 'K3'].includes(String(one.item_id)) ? { ...one, claim: 'seat-9' } : one)), limit: 5000, truncated: false }) : undefined
    })
    expect(await counts(ui)).toEqual([37, 37, 37, 37])
    isLater = true
    await ui.press({ key: 'refresh' })
    expect(await counts(ui)).toEqual([40, 40, 40, 40])
    expect((await ui.findAll({ type: 'Button', text: /K[123] / })).filter(one => one.key?.startsWith('seat-2-')).map(one => one.key)).toEqual(['seat-2-K1', 'seat-2-K2', 'seat-2-K3'])
    await ui.press({ key: 'tab-home' })
    expect((await ui.find({ key: 'claim-K1' }))?.text).toContain('seat-9')
    // Doctor's lines stay, under a notice that they are from an earlier read.
    expect((await ui.find({ key: 'refused-notice' }))?.text).toMatch(/from the read (just now|\d+m ago): .*the expired and stale claims/)
    // Both answer again: the ended claims read open again.
    isLater = false
    await ui.press({ key: 'refresh' })
    expect(await counts(ui)).toEqual([37, 37, 37, 37])
    await ui.unmount()
  })

  test('doctor read anew over an older item list does not change it either, and two refusals leave what one refresh read', async ($, on) => {
    let refusing: Verb[] = []
    const ui = await openOver($, on, '', verb => (refusing.includes(verb) ? refused('refused', 'database is locked') : older(verb)))
    refusing = ['doctor', 'query']
    await ui.press({ key: 'refresh' })
    expect(await counts(ui)).toEqual([37, 37, 37, 37])
    refusing = ['query']
    await ui.press({ key: 'refresh' })
    expect(await counts(ui)).toEqual([40, 40, 40, 40])
    await ui.unmount()
  })
})

describe('rows never stand beside those of another ledger', () => {
  const LOCKED = refused('refused', 'database is locked')
  const VIEW = { plugin: 'ledger', key: 'view' } as const
  const OLD = { db: '/db/old.db' }
  const NEW = { db: '/db/new.db' }
  const VERB_SCREENS = ['', 'needs', 'items', 'seats', 'decisions'] as const
  const oldItems = ['X1', 'X2'].map(id => row(id, 'chore', 'claimed', '2026-11-05T10:00:00Z', '2026-11-05T10:00:00Z', 'seat-old'))
  const LONG_AGO = '2026-11-05T12:00:00.000Z'

  /** What a pane over the old ledger held when its Database option was changed, an item open and a search made. */
  function heldFrom(source: string, over: Partial<View> = {}): View {
    return {
      screen: 'home', isOpen: true, loading: false, error: null, loadedAt: LONG_AGO, refused: [],
      readAt: { doctor: LONG_AGO, query: LONG_AGO, ready: LONG_AGO, decisions: LONG_AGO }, source, isSameRefresh: true,
      doctor: parseDoctor({ path: '/db/old.db', schema_version: 7, search: { status: 'current' }, expired_claims: { status: 'ok', items: [{ item_id: 'X9', holder: 'seat-old', expires_at: '2026-11-05T00:00:00Z' }] } }),
      items: parseItems({ items: oldItems }), ready: ['X1'],
      decisions: parseDecisions({ decisions: [{ ...DECISIONS.decisions[0]!, decision_event_id: 7, item_id: 'X1', effect: 'an old effect' }] }),
      asks: { rows: [{ eventId: 7, itemId: 'X1', title: 'title of X1', question: 'an old question', askedAt: LONG_AGO }], isCut: false, hasVerb: true, names: { 7: 'seat-old' } },
      typeFilter: 'chore', statusFilter: 'all', standingFilter: 'all', page: 0, itemId: 'X1',
      item: parseCard({ ...CARD, item_id: 'X1', title: 'title of X1' }),
      itemLoading: false, itemError: null, itemReadAt: LONG_AGO, siblings: ['X1', 'X2'], history: ['X2'], timelineOrder: 'newest', timelineKind: 'all',
      openEvents: [], openSpecs: [], expanded: 7, query: 'old words',
      hits: parseHits({ cards: [{ id: 'X1', item_id: 'X1', doc_type: 'item', title: 'title of X1', snippet: '', date: LONG_AGO, score: 1 }] }),
      searched: 'old words', verify: { ok: true, events: 99, message: 'ok, 99 events', at: LONG_AGO }, verifying: false, ...over,
    }
  }

  /** The engine's store, holding `held` until the plugin writes; `put` replaces what it holds, as another copy of the module would. */
  function store(on: On, held: View): { put: (value: View) => void; written: View[] } {
    let over: View | null = held
    const written: View[] = []
    on('state.get', VIEW, async (_, e, next) => {
      const real = await next(e)
      return over === null ? real : ({ value: { value: { shape: 'view-7', value: over }, version: real.value?.version ?? 0 } } as never)
    })
    on('state.set', VIEW, async (_, e, next) => {
      written.push((e.value as unknown as { value: View }).value)
      const set = await next(e)
      over = null
      return set
    })
    return { put: value => { over = value }, written }
  }

  /** Waits for `isDone`, and fails by name when it never comes. */
  async function until(what: string, isDone: () => boolean): Promise<void> {
    for (let turn = 0; turn < 20_000; turn += 1) {
      if (isDone()) return
      await Promise.resolve()
    }
    throw new Error(`never happened: ${what}`)
  }

  const start = { cwd: '/', surface: 'terminal', isInteractive: true } as const
  const OF_OLD = /X1|X2|X9|old\.db|old effect|99 events/

  for (const surface of ['terminal', 'desktop'] as const) {
    for (const broken of ['doctor', 'query', 'ready', 'decisions', 'questions'] as const) {
      test(`the Database option changed and ${broken} refused: no row of the old ledger on any screen, on ${surface}`, { options: NEW }, async ($, on) => {
        store(on, heldFrom(sourceOf(cliFrom(OLD))))
        engine(on, [], argv => (argv.includes(broken) ? LOCKED : answer(argv)))
        // The pane was open: the reloaded module reads the new ledger without being asked.
        await $.session.start(start)
        const ui = await $.ui.mount({ ...paneAt(100), surface })
        const notice = await ui.find({ key: 'refused-notice' })
        expect(notice?.text).toContain(`could not read ${broken}: database is locked`)
        expect(notice?.text).toContain('not shown: the ')
        expect(notice?.text).not.toContain('from the read')
        for (const screen of VERB_SCREENS) {
          await $.command.run(command(screen))
          expect((await ui.findAll({ text: OF_OLD })).map(one => one.text)).toEqual([])
        }
        // What did answer is drawn, the kept type filter not hiding it.
        await $.command.run(command(broken === 'query' ? 'decisions' : 'items'))
        expect(await ui.find({ key: broken === 'query' ? 'decision-row-21587' : 'row-A1' })).toBeDefined()
        await ui.unmount()
      })
    }
  }

  for (const [name, over, tab] of [['the open item', { screen: 'item' }, 'items'], ['the search hits', { screen: 'search' }, 'search'], ['the lists', { screen: 'needs' }, 'needs']] as const) {
    test(`before the new ledger is read, ${name} of the old one are gone, and nothing is said to be empty`, { options: NEW }, async ($, on) => {
      store(on, heldFrom(sourceOf(cliFrom(OLD)), over))
      engine(on, [])
      const ui = await $.ui.mount(paneAt(100))
      expect((await ui.find({ key: `tab-${tab}` }))?.props.variant).toBe('primary')
      // Not an Item screen with no item on it, which Refresh would look up in the new ledger.
      expect(await ui.find({ key: 'back' })).toBe(undefined)
      expect((await ui.findAll({ text: OF_OLD })).map(one => one.text)).toEqual([])
      expect(await ui.findAll({ type: 'Text', text: /^Nothing|No items match|No claim has outlived/ })).toEqual([])
      if (tab === 'needs') {
        expect((await ui.findAll({ type: 'Text', text: /^Not known: the items have not been read yet\.$/ })).length).toBe(2)
        expect((await ui.findAll({ type: 'Text', text: /^Not known: the open asks have not been read yet\.$/ })).length).toBe(1)
        expect((await ui.find({ type: 'Text', text: /^Not known: doctor/ }))?.text).toContain('doctor has not been read yet')
      }
      await ui.unmount()
    })
  }

  test('a changed command or folder is another ledger too', { options: { ...OLD, folder: '/elsewhere' } }, async ($, on) => {
    store(on, heldFrom(sourceOf(cliFrom(OLD)), { screen: 'items' }))
    engine(on, [])
    const ui = await $.ui.mount(paneAt(100))
    expect(await ui.find({ key: 'row-X1' })).toBe(undefined)
    await ui.unmount()
    const sources = [{}, OLD, NEW, { command: 'python3 -m ledger' }, { folder: '/elsewhere' }].map(options => sourceOf(cliFrom(options)))
    expect(new Set(sources).size).toBe(5)
  })

  test('the same ledger after a reload: its rows stay, and one refused read leaves the old rows with their age', { options: { ...OLD, band: false } }, async ($, on) => {
    const seen: string[][] = []
    store(on, heldFrom(sourceOf(cliFrom(OLD)), { screen: 'items' }))
    engine(on, seen, argv => (argv.includes('query') ? LOCKED : answer(argv)))
    await $.session.start(start)
    const ui = await $.ui.mount(paneAt(100))
    expect(await ui.find({ key: 'row-X1' })).toBeDefined()
    // The reload alone reads nothing: the rows are this ledger's.
    expect(seen).toEqual([])
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ key: 'row-X1' })).toBeDefined()
    expect((await ui.find({ key: 'refused-notice' }))?.text).toMatch(/from the read \d+[a-z]+ ago: the items/)
    await ui.unmount()
  })

  // One read of each kind, begun on the old ledger and answered only after the pane has gone over to the new one.
  for (const [name, press, held, slow] of [
    ['a refresh', 'refresh', { screen: 'items' }, 'query'],
    ['an item', 'row-A1', { screen: 'items', items: parseItems({ items: ITEMS }), typeFilter: 'all' }, 'card'],
    ['an item that is not there', 'row-X1', { screen: 'items' }, 'card'],
    ['a verify', 'verify', { screen: 'home' }, 'verify'],
    ['a search', null, { screen: 'search' }, 'search'],
  ] as const) {
    test(`${name} begun on the old ledger does not land after the switch`, { options: OLD }, async ($, on) => {
      let release = (): void => undefined
      const gate = new Promise<void>(resolve => { release = resolve })
      let began = (): void => undefined
      const beginning = new Promise<void>(resolve => { began = resolve })
      const seen: string[][] = []
      const kept = store(on, heldFrom(sourceOf(cliFrom(OLD)), held as Partial<View>))
      engine(on, seen, async argv => {
        if (argv.includes(slow)) {
          began()
          await gate
        }
        return answer(argv)
      })
      const ui = await $.ui.mount(paneAt(100))
      const pressed: Promise<unknown> = press === null ? ui.input({ key: 'query', text: 'train' }) : ui.press({ key: press })
      await beginning
      const fresh = heldFrom(sourceOf(cliFrom(NEW)), { items: [], hits: [], item: null, itemId: null, verify: null, searched: null })
      kept.put(fresh)
      const before = kept.written.length
      release()
      await pressed
      for (const value of kept.written.slice(before)) expect(value).toEqual(fresh)
      // Nor does the item it did not find become a search, which would take the view back to the old ledger.
      if (slow !== 'search') expect(seen.filter(argv => argv.includes('search'))).toEqual([])
      await ui.unmount()
    })
  }

  test('a word that names no item is not searched for on the old ledger once the pane has left it', { options: OLD }, async ($, on) => {
    let release = (): void => undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    const seen: string[][] = []
    const kept = store(on, heldFrom(sourceOf(cliFrom(OLD))))
    engine(on, seen, async argv => {
      if (argv.includes('card')) await gate
      return answer(argv)
    })
    await $.session.start(start)
    const ran = $.command.run(command('nowhere'))
    await until('the card is asked for', () => seen.some(argv => argv.includes('card')))
    kept.put(heldFrom(sourceOf(cliFrom(NEW))))
    release()
    await ran
    const ui = await $.ui.mount(paneAt(100))
    await ui.press({ key: 'tab-items' })
    expect(seen.filter(argv => argv.includes('search'))).toEqual([])
    await ui.unmount()
  })

  for (const broken of ['doctor', 'query', 'ready', 'decisions', 'questions'] as const) {
    test(`a database that went away and one made anew at its path, with ${broken} refused: nothing of the first is left`, async ($, on) => {
      const MISSING = refused('missing_db', 'database does not exist: /db/home.db')
      let state: 'first' | 'gone' | 'anew' = 'first'
      const first: Partial<Record<Verb, Ran>> = {
        doctor: ok({ path: '/db/old.db', schema_version: 7, search: { status: 'current' }, expired_claims: { status: 'ok', items: [{ item_id: 'X9', holder: 'seat-old', expires_at: '2026-11-05T00:00:00Z' }] } }),
        query: ok({ items: oldItems }),
        ready: ok({ items: [oldItems[0]] }),
        decisions: ok({ decisions: [{ ...DECISIONS.decisions[0]!, decision_event_id: 7, item_id: 'X1', effect: 'an old effect' }] }),
        questions: ok({ questions: [{ item_id: 'X1', asked_event_id: 7, title: 'title of X1', question: 'an old question', recorded_at: LONG_AGO }], limit: 1000, truncated: false }),
      }
      const ui = await openOver($, on, 'items', verb => (state === 'first' ? first[verb] : state === 'gone' ? MISSING : verb === broken ? LOCKED : undefined))
      expect(await ui.find({ key: 'row-X1' })).toBeDefined()
      state = 'gone'
      await ui.press({ key: 'refresh' })
      expect((await ui.find({ type: 'Text', text: /No ledger database yet/ }))?.text).toBe('No ledger database yet')
      expect((await ui.findAll({ text: OF_OLD })).map(one => one.text)).toEqual([])
      state = 'anew'
      await ui.press({ key: 'refresh' })
      const notice = await ui.find({ key: 'refused-notice' })
      expect(notice?.text).toContain('not shown: the ')
      expect(notice?.text).not.toContain('from the read')
      for (const screen of VERB_SCREENS) {
        await $.command.run(command(screen))
        expect((await ui.findAll({ text: OF_OLD })).map(one => one.text)).toEqual([])
      }
      await ui.unmount()
    })
  }

  test('a search that finds the database gone drops the rows as well', async ($, on) => {
    let isGone = false
    const ui = await openOver($, on, 'items', verb => (isGone && verb === 'search' ? refused('missing_db', 'database does not exist: /db/home.db') : isGone && verb === 'query' ? LOCKED : undefined))
    expect(await ui.find({ key: 'row-A1' })).toBeDefined()
    isGone = true
    await ui.press({ key: 'tab-search' })
    await ui.input({ key: 'query', text: 'train' })
    expect(await ui.find({ type: 'Text', text: /No ledger database yet/ })).toBeDefined()
    // The next reads find a database there again, and one of them is refused.
    await $.command.run(command('items'))
    expect(await ui.find({ key: 'row-A1' })).toBe(undefined)
    expect((await ui.find({ key: 'refused-notice' }))?.text).toContain('not shown: the items')
    await ui.unmount()
  })

  for (const [name, slow, held] of [['an item', 'card', { screen: 'item', itemId: 'A1', item: null }], ['a search', 'search', { screen: 'search' }]] as const) {
    test(`${name} answered by a database that has gone since does not land over the quick start`, async ($, on) => {
      let release = (): void => undefined
      const gate = new Promise<void>(resolve => { release = resolve })
      const kept = store(on, heldFrom(sourceOf(cliFrom({})), held as Partial<View>))
      const seen: string[][] = []
      engine(on, seen, async argv => {
        if (argv.includes(slow)) await gate
        // The lists wait until the slower read has begun, so it is in flight when they find the database gone.
        await until(`${slow} is asked for`, () => seen.some(one => one.includes(slow)))
        return argv.includes(slow) || argv.includes('export-item') ? answer(argv) : refused('missing_db', 'database does not exist: /db/home.db')
      })
      const ui = await $.ui.mount(paneAt(100))
      const pressed = ui.press({ key: 'refresh' })
      await until('the quick start is drawn', () => kept.written.some(one => one.error !== null))
      release()
      await pressed
      const last = kept.written[kept.written.length - 1]!
      expect([last.error, last.item, last.hits, last.loading, last.itemLoading]).toEqual(['no database: database does not exist: /db/home.db', null, [], false, false])
      await ui.unmount()
    })
  }
})

describe('the pane over captured ledger 0.7.0 answers', () => {
  const printed = (stdout: string): Ran => ({ exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false })
  function captured(argv: readonly string[]): Ran {
    switch (argv.find(word => (READ_VERBS as readonly string[]).includes(word))) {
      case 'doctor':
        return printed(LEDGER_0_7_0_DOCTOR_STDOUT)
      case 'query':
        return printed(LEDGER_0_7_0_QUERY_STDOUT)
      case 'ready':
        return printed(LEDGER_0_7_0_READY_STDOUT)
      case 'decisions':
        return printed(LEDGER_0_7_0_DECISIONS_STDOUT)
      case 'questions':
        // Made up, in the shape 0.7.0 answers: this verb is not among the captured answers.
        return ok({ questions: [{ item_id: 'hedge', asked_event_id: 9, title: 'A hedge', question: 'Hedge or wall?', recorded_at: '2026-01-01T00:00:02Z' }], limit: 1000, truncated: false })
      case 'events':
        return refused('not_found', 'event not found: 9')
      case 'card':
        return printed(argv.includes('pond') ? LEDGER_0_7_0_CARD_POND_STDOUT : argv.includes('hedge') ? LEDGER_0_7_0_CARD_HEDGE_STDOUT : LEDGER_0_7_0_CARD_NONE_STDOUT)
      case 'export-item':
        return printed(argv.includes('pond') ? LEDGER_0_7_0_EXPORT_POND_STDOUT : LEDGER_0_7_0_CARD_NONE_STDOUT)
      case 'search':
        return printed(LEDGER_0_7_0_SEARCH_STDOUT)
      default:
        return printed(LEDGER_0_7_0_VERIFY_STDOUT)
    }
  }

  async function open($: Parameters<TestBody>[0], on: On, args: string, surface: 'terminal' | 'desktop') {
    engine(on, [], captured)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await $.command.run(command(args))
    const ui = await $.ui.mount({ ...paneAt(100), surface })
    await ui.press({ key: 'refresh' })
    return ui
  }

  for (const surface of ['terminal', 'desktop'] as const) {
    test(`every list screen draws, with no notice, on ${surface}`, async ($, on) => {
      const ui = await open($, on, '', surface)
      expect(await ui.find({ key: 'refused-notice' })).toBe(undefined)
      expect((await ui.find({ type: 'Text', text: /schema 10/ }))?.text).toContain('/data/home.db · schema 10')
      expect((await ui.find({ key: 'tile-ready' }))?.text).toBe('3 ready')
      expect((await ui.find({ key: 'tile-claimed' }))?.text).toBe('2 claimed')
      expect((await ui.find({ key: 'expired-pond' }))?.text).toContain('ledger --db /data/home.db state pond --status open')
      expect(await ui.find({ key: 'stale-claims' })).toBe(undefined)

      await ui.press({ key: 'tab-needs' })
      expect((await ui.find({ key: 'ask-9' }))?.text).toContain('hedge')
      expect(await ui.find({ key: 'blocked-fence' })).toBeDefined()
      expect((await ui.findAll({ type: 'Button', text: /seat-[ab]/ })).map(one => one.key)).toEqual(['claimed-beds', 'claimed-shed'])
      expect((await ui.find({ key: 'expired-pond' }))?.text).toContain('seat-c')

      await ui.press({ key: 'tab-items' })
      expect((await ui.find({ key: 'row-garden' }))?.text).toContain('2 of 3')
      await ui.press({ key: 'tab-decisions' })
      expect((await ui.find({ key: 'decision-row-15' }))?.text).toContain('A hedge on the north side')
      await ui.press({ key: 'tab-home' })
      await ui.press({ key: 'verify' })
      expect((await ui.find({ type: 'Text', text: /ok, 27 events/ }))?.text).toContain('● ok, 27 events')
      await ui.unmount()
    })
  }

  test('an item whose lease has ended says so, although the card reads open', async ($, on) => {
    const ui = await open($, on, 'pond', 'terminal')
    const claim = await ui.find({ key: 'claim' })
    expect(claim?.text).toMatch(/^claimed by seat-c · lease ended \d+[smhd] ago$/)
    expect((await ui.find({ key: 'lease-ended' }))?.text).toBe('lease ended; a takeover may claim it')
    await ui.unmount()
  })

  test('an open question draws its options', async ($, on) => {
    const ui = await open($, on, 'hedge', 'terminal')
    expect((await ui.find({ key: 'options' }))?.text).toContain('B) Wall — faster, dearer')
    await ui.unmount()
  })

  test('its refusal for a database that is not there draws the quick start', async ($, on) => {
    const missing: Partial<Record<Verb, string>> = { doctor: LEDGER_0_7_0_MISSING_DOCTOR_STDOUT, query: LEDGER_0_7_0_MISSING_QUERY_STDOUT, ready: LEDGER_0_7_0_MISSING_READY_STDOUT, decisions: LEDGER_0_7_0_MISSING_DECISIONS_STDOUT, questions: LEDGER_0_7_0_MISSING_QUERY_STDOUT }
    const ui = await openOver($, on, '', verb => printed(missing[verb]!))
    expect((await ui.find({ type: 'Text', text: /No ledger database yet/ }))?.text).toBe('No ledger database yet')
    expect(await ui.find({ key: 'refused-notice' })).toBe(undefined)
    await ui.unmount()
  })
})
