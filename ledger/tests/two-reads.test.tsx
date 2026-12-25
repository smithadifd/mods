import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { Item, View } from '../types'
import { cliFrom, dataOf, parseCard, parseDoctor, parseEvents, parseHits, sourceOf } from '../hooks/cli'
import { NO_ASKS, leaseEndOf } from '../hooks/model'
import {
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
} from './ledger-0.7.0'

// What can happen between two steps of one action, or between two reads of one item. The module here runs with the old
// database option; the option's change is what the module of the new one does to the kept view: it takes it over.

// The band reads on its own, apart from the pane, and has its own tests: here it is off.
const OLD = { db: '/db/old.db', refreshSeconds: 30, band: false }
const PANE = {
  plugin: 'ledger',
  surface: 'terminal',
  component: 'Pane',
  requestId: 'ledger',
  props: { title: 'Ledger', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const ANSWERS: Record<string, string> = {
  doctor: LEDGER_0_7_0_DOCTOR_STDOUT,
  query: LEDGER_0_7_0_QUERY_STDOUT,
  ready: LEDGER_0_7_0_READY_STDOUT,
  decisions: LEDGER_0_7_0_DECISIONS_STDOUT,
  card: LEDGER_0_7_0_CARD_POND_STDOUT,
  'export-item': LEDGER_0_7_0_EXPORT_POND_STDOUT,
  search: LEDGER_0_7_0_SEARCH_STDOUT,
}
const GONE: Record<string, string> = {
  ...ANSWERS,
  doctor: LEDGER_0_7_0_MISSING_DOCTOR_STDOUT,
  query: LEDGER_0_7_0_MISSING_QUERY_STDOUT,
  ready: LEDGER_0_7_0_MISSING_READY_STDOUT,
  decisions: LEDGER_0_7_0_MISSING_DECISIONS_STDOUT,
}

function ran(stdout: string): { exitCode: number; stdout: string; stderr: string } {
  return { exitCode: 0, stdout, stderr: '' }
}

function row(id: string): Item {
  return { id, type: 'ticket', title: `the row ${id}`, status: 'open', owner: null, claim: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }
}

/** An open pane, read a moment ago from the ledger these options name. */
function viewAt(options: Record<string, unknown>, over: Partial<View>): View {
  const at = '2026-01-01T06:00:00Z'
  return {
    screen: 'items',
    isOpen: true,
    loading: false,
    error: null,
    loadedAt: at,
    refused: [],
    readAt: { doctor: at, query: at, ready: at, decisions: at, questions: at },
    source: sourceOf(cliFrom(options)),
    isSameRefresh: true,
    doctor: parseDoctor(dataOf('doctor', ran(LEDGER_0_7_0_DOCTOR_STDOUT))),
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
    ...over,
  }
}

/** What the new option's module has made of the pane: its own ledger, with its own row. */
const NEW_VIEW = viewAt({ db: '/db/new.db' }, { items: [row('N1')], ready: ['N1'] })

/** The kept view and the ledger beneath the mod. `onRead` and `onWrite` may put another view in its place right after. */
function world(on: On, start: View, answers: Record<string, string> = ANSWERS) {
  const it = {
    view: start,
    seen: [] as string[],
    onRead: undefined as (() => View | undefined) | undefined,
    onWrite: undefined as ((written: View) => View | undefined) | undefined,
  }
  let version = 1
  const swap = (next: View | undefined): void => {
    if (next === undefined) return
    it.view = next
    version += 1
  }
  on('state.get', { plugin: 'ledger', key: 'view' }, () => {
    const value = { value: { shape: 'view-7', value: it.view }, version }
    swap(it.onRead?.())
    return { value }
  })
  on('state.set', { plugin: 'ledger', key: 'view' }, (_, e) => {
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isSet: false, version } }
    it.view = (e.value as { value: View }).value
    version += 1
    const landed = version
    swap(it.onWrite?.(it.view))
    return { value: { isSet: true, version: landed } }
  })
  on('command.register', () => ({ value: { command: 'ledger' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('process.run', (_, e) => {
    const verb = e.argv.find(one => one in ANSWERS) ?? ''
    it.seen.push(verb)
    return { value: { ...ran(answers[verb] ?? ''), isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return it
}

/** Replaces the view with the new ledger's once, when `isTime` says so. */
function once(isTime: (written: View) => boolean): (written: View) => View | undefined {
  let isDone = false
  return written => {
    if (isDone || !isTime(written)) return undefined
    isDone = true
    return NEW_VIEW
  }
}

/** The same after the `nth` read of the view from here. */
function atRead(nth: number): () => View | undefined {
  let reads = 0
  return () => {
    reads += 1
    return reads === nth ? NEW_VIEW : undefined
  }
}

async function press($: Engine, label: RegExp): Promise<void> {
  const ui = await $.ui.mount(PANE)
  const key = (await ui.findAll({ type: 'Button' })).find(one => label.test(one.text))?.key
  if (key === undefined) throw new Error(`no button reads ${label}`)
  await ui.press({ key })
  await ui.unmount()
}

/** The view is the one the new ledger's module left, untouched: where it is from and what it lists first, then all of it. */
function staysNew(view: View): void {
  const inShort = (one: View): unknown[] => [one.source, one.screen, one.itemId, one.query, one.items.map(each => each.id)]
  expect(inShort(view)).toEqual(inShort(NEW_VIEW))
  expect(view).toEqual(NEW_VIEW)
}

/** `/ledger` with these words, typed at the prompt. */
async function typed($: Engine, args: string): Promise<void> {
  await $.command.run({ command: 'ledger', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
}

const POND = { ...parseCard(dataOf('card', ran(LEDGER_0_7_0_CARD_POND_STDOUT))), events: parseEvents(dataOf('export-item', ran(LEDGER_0_7_0_EXPORT_POND_STDOUT))).events }
const HITS = parseHits(dataOf('search', ran(LEDGER_0_7_0_SEARCH_STDOUT)))

describe('the option changes between two steps: the pane stays on the new ledger with its rows', () => {
  test('a search that is cleared', { options: OLD }, async ($, on) => {
    const it = world(on, viewAt(OLD, { screen: 'search', query: 'hedge', searched: 'hedge', hits: HITS }))
    const ui = await $.ui.mount(PANE)
    const key = (await ui.find({ type: 'Input' }))?.key ?? ''
    it.onWrite = once(written => written.query === '' && written.screen === 'search')
    await ui.input({ key, text: '' })
    staysNew(it.view)
  })

  test('a search that is cleared with nothing between the steps loses its hits', { options: OLD }, async ($, on) => {
    const it = world(on, viewAt(OLD, { screen: 'search', query: 'hedge', searched: 'hedge', hits: HITS }))
    const ui = await $.ui.mount(PANE)
    await ui.input({ key: (await ui.find({ type: 'Input' }))?.key ?? '', text: '' })
    expect([it.view.query, it.view.searched, it.view.hits, it.view.loading]).toEqual(['', null, [], false])
  })

  test('an item opened from a list', { options: OLD }, async ($, on) => {
    const it = world(on, viewAt(OLD, { items: [row('A1')] }))
    it.onWrite = once(written => written.siblings.includes('A1'))
    await press($, /A1/)
    staysNew(it.view)
    expect(it.seen).toEqual([])
  })

  test('a step to the next item', { options: OLD }, async ($, on) => {
    const it = world(on, viewAt(OLD, { screen: 'item', itemId: 'pond', item: POND, siblings: ['pond', 'A2'] }))
    const ui = await $.ui.mount(PANE)
    const key = (await ui.find({ type: 'Button', text: /^Next$/ }))?.key ?? ''
    it.onRead = atRead(1)
    await ui.press({ key })
    staysNew(it.view)
    expect(it.seen).toEqual([])
  })

  test('the way back to the last item, before its first step and between its two', { options: OLD }, async ($, on) => {
    const start = viewAt(OLD, { screen: 'item', itemId: 'pond', item: POND, history: ['A0'] })
    const it = world(on, start)
    const ui = await $.ui.mount(PANE)
    const key = (await ui.find({ type: 'Button', text: /^Last item$/ }))?.key ?? ''
    it.onRead = atRead(1)
    await ui.press({ key })
    staysNew(it.view)

    it.onRead = undefined
    it.view = start
    it.onWrite = once(written => written.history.length === 0 && written.itemId === 'pond')
    await ui.redraw()
    await ui.press({ key })
    staysNew(it.view)
    expect(it.seen).toEqual([])
  })

  for (const [what, over, verb] of [
    ['an open item', { screen: 'item', itemId: 'pond', item: POND }, 'card'],
    ['a search', { screen: 'search', query: 'hedge', searched: 'hedge', hits: HITS }, 'search'],
  ] as const) {
    test(`Refresh on ${what}`, { options: OLD }, async ($, on) => {
      const it = world(on, viewAt(OLD, over))
      const ui = await $.ui.mount(PANE)
      const key = (await ui.find({ type: 'Button', text: /^Refresh$/ }))?.key ?? ''
      // The lists' first step has just been written; the open item or the words are looked up after it.
      it.onWrite = once(written => written.loading)
      await ui.press({ key })
      staysNew(it.view)
      expect(it.seen).not.toContain(verb)
    })
  }

  test('the timer, whether the option changed before it fired or as it did', { options: OLD }, async ($, on) => {
    const clock = mock.clock(on)
    const it = world(on, viewAt(OLD, {}))
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    it.onRead = atRead(1)
    await clock.advance(30_000)
    staysNew(it.view)
    await clock.advance(30_000)
    staysNew(it.view)
    expect(it.seen).toEqual([])
  })

  for (const [args, what, verbs] of [
    ['', 'Home', []],
    ['needs', 'a screen', []],
    ['blocked', 'a filter', []],
    ['pond', 'an item', ['card', 'export-item']],
    ['two words', 'a search', ['search']],
  ] as const) {
    test(`the command for ${what}, once the pane is open`, { options: OLD }, async ($, on) => {
      const clock = mock.clock(on)
      const it = world(on, viewAt(OLD, { isOpen: false }))
      it.onWrite = once(written => written.isOpen)
      await typed($, args)
      // The command answers before the reads it started are done.
      await clock.settle()
      staysNew(it.view)
      for (const verb of [...verbs, 'doctor', 'query']) expect(it.seen).not.toContain(verb)
    })
  }

  test('a word that names no item: the search it turns into', { options: OLD }, async ($, on) => {
    const none = JSON.stringify({ ok: false, data: null, error: { code: 'not_found', message: 'item not found: nowhere' } })
    const clock = mock.clock(on)
    const it = world(on, viewAt(OLD, { isOpen: false }), { ...ANSWERS, card: none })
    it.onWrite = once(written => written.itemError !== null)
    await typed($, 'nowhere')
    await clock.settle()
    staysNew(it.view)
    expect(it.seen).not.toContain('search')
  })
})

test('the command itself takes the view over from another ledger, and so does the first step of Refresh', { options: OLD }, async ($, on) => {
  const clock = mock.clock(on)
  const it = world(on, NEW_VIEW)
  await typed($, 'items')
  await clock.settle()
  expect([it.view.source, it.view.screen, it.view.items.map(one => one.id).includes('pond')]).toEqual([sourceOf(cliFrom(OLD)), 'items', true])
  it.view = NEW_VIEW
  await press($, /^Refresh$/)
  expect([it.view.source, it.view.items.map(one => one.id).includes('pond')]).toEqual([sourceOf(cliFrom(OLD)), true])
})

test('the database goes away under an open item: the pane is on Items with no item, and Refresh asks for no card', { options: OLD }, async ($, on) => {
  const it = world(on, viewAt(OLD, { screen: 'item', itemId: 'pond', item: POND }), GONE)
  await press($, /^Refresh$/)
  expect([it.view.screen, it.view.itemId, it.view.item, it.view.itemLoading]).toEqual(['items', null, null, false])
  expect(it.view.error).toMatch(/^no database/)
  it.seen.length = 0
  await press($, /^Refresh$/)
  expect(it.seen).toContain('query')
  expect(it.seen).not.toContain('card')
})

test('a search that finds the database gone stays on Search', { options: OLD }, async ($, on) => {
  const missing = LEDGER_0_7_0_MISSING_QUERY_STDOUT
  const it = world(on, viewAt(OLD, { screen: 'search', itemId: 'pond' }), { ...GONE, search: missing })
  const ui = await $.ui.mount(PANE)
  await ui.input({ key: (await ui.find({ type: 'Input' }))?.key ?? '', text: 'hedge' })
  expect([it.view.screen, it.view.query]).toEqual(['search', 'hedge'])
  expect(it.view.error).toMatch(/^no database/)
})

describe('the card and the log of one item are two reads: an ended lease counts only for the claim the card names', () => {
  const log = parseEvents(dataOf('export-item', ran(LEDGER_0_7_0_EXPORT_POND_STDOUT))).events
  const first = log.find(one => one.kind === 'item.state')!
  const HOUR = 3_600_000
  // The captured claim is event 20, its lease a second long and over for hours.
  const now = Date.parse('2026-01-01T06:00:00Z')
  const again = { ...first, id: 31, recordedAt: '2026-01-01T05:59:59Z', payload: { ...first.payload, expires_at: new Date(now + HOUR).toISOString() } }
  /** An older ledger's card: it says claimed whatever the lease does. */
  const claimed = { ...POND, status: 'claimed', events: log }

  /** The Item screen's header, the line under its title and its Now lines, over one card and one log. */
  async function drawn($: Engine, on: On, item: View['item']): Promise<{ status: string; underTitle: boolean; claim: string; ended: boolean }> {
    world(on, viewAt(OLD, { screen: 'item', itemId: 'pond', item }))
    const ui = await $.ui.mount(PANE)
    const text = (await ui.findAll({ type: 'Text' })).map(one => one.text)
    return {
      status: text.find(one => /^[●◆] (open|claimed)$/.test(one)) ?? 'none',
      underTitle: text.some(one => /^minted .* lease ends /.test(one)),
      claim: (text.find(one => one.startsWith('claimed by')) ?? 'none').replace(/ ended .* ago$/, ' ended'),
      ended: text.some(one => one.startsWith('lease ended;')),
    }
  }

  for (const [who, holder] of [['another holder', 'seat-d'], ['the same holder', 'seat-c']] as const) {
    test(`claimed anew by ${who}, with the log from before: the card stands`, { options: OLD }, async ($, on) => {
      expect(await drawn($, on, { ...claimed, claim: holder, owner: holder, sourceEventIds: [19, 31] })).toEqual({ status: '◆ claimed', underTitle: false, claim: `claimed by ${holder}`, ended: false })
    })
  }

  test('both answers from after the new claim: claimed, with the new lease', { options: OLD }, async ($, on) => {
    // The pane goes by the real clock, so this lease ends an hour from it.
    const running = { ...again, payload: { ...again.payload, expires_at: new Date(Date.now() + HOUR + 60_000).toISOString() } }
    const item = { ...claimed, sourceEventIds: [19, 31], events: [running, ...log] }
    expect(await drawn($, on, item)).toEqual({ status: '◆ claimed', underTitle: true, claim: 'claimed by seat-c · lease ends in 61m', ended: false })
  })

  test('an older ledger that still says claimed, its own claim\'s lease ended: open', { options: OLD }, async ($, on) => {
    expect(await drawn($, on, claimed)).toEqual({ status: '● open', underTitle: true, claim: 'claimed by seat-c · lease ended', ended: true })
  })

  test('which lease ends when: the claim\'s event among the card\'s sources decides, and the card stands when it cannot be matched', () => {
    const end = '2026-01-01T00:00:04.420Z'
    expect(leaseEndOf(claimed, now)).toBe(end)
    // A log newer than the card: the ended lease in it is not the card's claim's either.
    expect(leaseEndOf({ ...claimed, events: [{ ...again, payload: first.payload }, ...log] }, now)).toBe(null)
    // A card that names no sources cannot be matched with a log.
    expect(leaseEndOf({ ...claimed, sourceEventIds: [] }, now)).toBe(null)
    // Progress on the card that the log does not hold yet may have renewed the lease; progress it holds has not.
    expect(leaseEndOf({ ...claimed, progress: [{ eventId: 28, text: 'renewed', href: null }] }, now)).toBe(null)
    expect(leaseEndOf({ ...claimed, progress: [{ eventId: 20, text: 'old', href: null }, { eventId: null, text: 'no id', href: null }] }, now)).toBe(end)
    // A lease still running is told as before, and ledger 0.7.0's own card, open with a holder, needs no match.
    expect(leaseEndOf({ ...claimed, sourceEventIds: [] }, Date.parse('2026-01-01T00:00:04Z'))).toBe(end)
    expect(leaseEndOf({ ...POND, sourceEventIds: [] }, now)).toBe(end)
  })
})
