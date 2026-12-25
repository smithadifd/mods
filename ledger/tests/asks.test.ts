import { describe, expect, test } from 'claude-code/testing'

import type { AskReading, BandAsks } from '../types'
import { ASK_MS, LOOK_MS, bandText, canShare, entryOf, isAbsolute, keyFor, lookIn, parseShared, take, toastText, waitFor } from '../hooks/asks'
import { LedgerError, isMissingQuestions, listData, parseActors, parseAsks } from '../hooks/cli'
import { NO_ASKS, unnamed, withRows } from '../hooks/model'
import { DAY, HOUR, LOCKED, MINUTE, NOW, NO_SUCH_VERB, ask, manyAsks, ok, refused } from './asks-data'

const reading = (readAt: number, ids: readonly number[], over: Partial<AskReading> = {}): AskReading => ({ readAt, asks: ids.map(id => ({ id, at: NOW - HOUR })), isCut: false, ...over })
const NOTHING = { reading: null, claim: null }

describe('the answer to `questions`', () => {
  test('rows come out oldest first by the event that asked, once each, two on one item kept apart', () => {
    const { rows, isCut } = parseAsks({ questions: [ask(9, 'fence', NOW), ask(4, 'fence', NOW - DAY), ask(9, 'fence', NOW)], limit: 1000, truncated: false })
    expect(rows.map(one => [one.eventId, one.itemId])).toEqual([[4, 'fence'], [9, 'fence']])
    expect(rows[0]).toEqual({ eventId: 4, itemId: 'fence', title: 'Paint the fence', question: 'Which paint for the fence?', askedAt: '2030-01-14T12:00:00.000Z' })
    expect(isCut).toBe(false)
    expect(parseAsks({ questions: [ask(1, 'fence', NOW)], truncated: true }).isCut).toBe(true)
  })

  test('the code `empty` is a good answer of none; any other refusal and any other shape is not', () => {
    expect(parseAsks(listData('questions', refused('empty', 'no open questions')))).toEqual({ rows: [], isCut: false })
    for (const bad of [LOCKED, NO_SUCH_VERB, ok(null), ok({ items: [] }), ok({ questions: 'none' }), { ...LOCKED, stdout: '' }]) {
      expect(() => listData('questions', bad)).toThrow()
    }
  })

  test('a row that names no ask or no item makes the answer unreadable: it is never left out of the count', () => {
    for (const bad of [{ asked_event_id: 0 }, { asked_event_id: '4' }, { asked_event_id: 1.5 }, { asked_event_id: undefined }, { item_id: '' }, { item_id: 7 }]) {
      expect(() => parseAsks({ questions: [ask(1, 'fence', NOW), ask(2, 'gate', NOW, bad)] })).toThrow('a row names no ask or no item')
    }
    expect(() => parseAsks({ questions: [ask(1, 'fence', NOW), 'junk'] })).toThrow('a row names no ask or no item')
  })

  test('only the refusal of the word itself means an older ledger', () => {
    const said = (code: string, message: string, verb: 'questions' | 'query' = 'questions'): boolean => isMissingQuestions(new LedgerError(verb, code, message))
    const choice = "argument verb: invalid choice: 'questions' (choose from 'doctor', 'query')"
    expect(said('usage', choice)).toBe(true)
    expect(said('usage', 'argument verb: invalid choice: questions (choose from doctor, query)')).toBe(true)
    // Without `--json` for its own errors, the parser's line is on stderr and there is no envelope.
    expect(said('no-output', `ledger: error: ${choice}`)).toBe(true)
    expect(said('usage', 'argument --limit: 1000 is out of range')).toBe(false)
    expect(said('usage', "argument --type: invalid choice: 'other' (choose from 'questions')")).toBe(false)
    expect(said('usage', choice, 'query')).toBe(false)
    expect(said('refused', choice)).toBe(false)
    expect(isMissingQuestions(new Error(choice))).toBe(false)
  })
})

describe('who asked', () => {
  test('is read by event id; an event not asked about is left out, and one that names nobody says so', () => {
    const data = { events: [{ id: 4, actor: ' painter ' }, { id: 5, actor: null }, { id: 6, actor: 'other' }, { id: '7', actor: 'x' }, 'junk'] }
    expect(parseActors(data, [4, 5, 7])).toEqual({ 4: 'painter', 5: '' })
    expect(parseActors(null, [4])).toEqual({})
  })

  test('is asked for once per ask: a new list keeps the names of the asks still in it and drops the others', () => {
    const { rows } = parseAsks({ questions: [ask(4, 'fence', NOW), ask(9, 'gate', NOW)] })
    const next = withRows({ ...NO_ASKS, names: { 3: 'gone', 4: '' } }, rows, false)
    expect(next.names).toEqual({ 4: '' })
    expect(unnamed(next)).toEqual([9])
  })
})

describe('the key of a ledger', () => {
  test('is a digest: the same for one path, another for another, and it does not hold the path', async () => {
    const [one, again, other] = await Promise.all([keyFor('/made-up/one.db'), keyFor('/made-up/one.db'), keyFor('/made-up/two.db')])
    expect(one).toMatch(/^asks-1:[0-9a-f]{64}$/)
    expect(again).toBe(one)
    expect(other === one).toBe(false)
  })

  test('only an absolute path names one file from every folder', () => {
    for (const path of ['/a/b.db', 'C:\\a\\b.db', 'c:/a/b.db', '\\\\host\\a.db']) expect(isAbsolute(path)).toBe(true)
    for (const path of ['', 'b.db', './b.db', '../b.db', '~/b.db', 'C:b.db']) expect(isAbsolute(path)).toBe(false)
  })
})

describe('the shared entry', () => {
  const good = { v: 1, readAt: NOW - 10, asks: [[4, NOW - HOUR], [9, null]], claim: { by: 'other', until: NOW + 100 } }

  test('reads back what is written', () => {
    const read = parseShared(good, NOW)
    expect(read).toEqual({ reading: { readAt: NOW - 10, asks: [{ id: 4, at: NOW - HOUR }, { id: 9, at: null }], isCut: false }, claim: { by: 'other', until: NOW + 100 } })
    expect(entryOf(read)).toEqual(good)
    expect(parseShared(entryOf(NOTHING), NOW)).toEqual(NOTHING)
    const claimed = { reading: null, claim: { by: 'other', until: NOW + ASK_MS } }
    expect(parseShared(entryOf(claimed), NOW)).toEqual(claimed)
    // No ask is open: a reading, not the lack of one.
    expect(parseShared({ ...good, asks: [] }, NOW).reading).toEqual({ readAt: NOW - 10, asks: [], isCut: false })
  })

  test('counts for nothing in any other form, of another version, or read in the future', () => {
    const { v, ...noVersion } = good
    const bad: unknown[] = [
      undefined, null, 7, 'text', [], {}, noVersion, { ...good, v: 0 }, { ...good, v: 2 }, { ...good, v: '1' }, { ...good, title: 'more' },
      { ...good, readAt: NOW + 1 }, { ...good, readAt: -1 }, { ...good, readAt: Number.NaN }, { ...good, readAt: '1' }, { ...good, readAt: null }, { ...good, asks: null },
      { ...good, asks: {} }, { ...good, asks: [4] }, { ...good, asks: [[4]] }, { ...good, asks: [[4, NOW, 'text']] }, { ...good, asks: [['4', NOW]] },
      { ...good, asks: [[0, NOW]] }, { ...good, asks: [[1.5, NOW]] }, { ...good, asks: [[4, 'now']] }, { ...good, asks: [[4, 9e15]] },
      { ...good, asks: [[9, NOW], [4, NOW]] }, { ...good, asks: [[4, NOW], [4, NOW]] },
      { ...good, asks: Array.from({ length: 1001 }, (_, index) => [index + 1, NOW]) },
    ]
    expect(v).toBe(1)
    for (const value of bad) expect(parseShared(value, NOW)).toEqual(NOTHING)
  })

  test('a claim of an unknown form, or that ends later than a claim can, has ended; the reading beside it stands', () => {
    for (const claim of [7, 'other', [], {}, { by: 'other' }, { by: '', until: NOW + 1 }, { by: 7, until: NOW + 1 }, { by: 'other', until: 'soon' }, { by: 'other', until: NOW + ASK_MS + 1 }, { by: 'other', until: NOW + 1, title: 'more' }]) {
      const read = parseShared({ ...good, claim }, NOW)
      expect(read.claim).toBe(null)
      expect(read.reading?.asks.length).toBe(2)
    }
  })

  test('a list of a thousand reads as cut short, and a shorter one that was cut is not shared', () => {
    const asks = Array.from({ length: 1000 }, (_, index): [number, number] => [index + 1, NOW])
    expect(parseShared({ ...good, asks }, NOW).reading?.isCut).toBe(true)
    expect(parseShared({ ...good, asks: asks.slice(1) }, NOW).reading?.isCut).toBe(false)
    expect(canShare(reading(NOW, [1, 2]))).toBe(true)
    expect(canShare(reading(NOW, [1, 2], { isCut: true }))).toBe(false)
    expect(canShare(reading(NOW, asks.map(([id]) => id), { isCut: true }))).toBe(true)
  })

  test('says when the ledger is to be read again, and when to look before the next interval', () => {
    const at = (readAt: number | null, until: number | null) => ({ reading: readAt === null ? null : reading(readAt, []), claim: until === null ? null : { by: 'other', until } })
    expect(waitFor(NOTHING, NOW)).toBe(0)
    expect(waitFor(at(NOW - ASK_MS, NOW), NOW)).toBe(0)
    expect(waitFor(at(NOW - 20_000, null), NOW)).toBe(40_000)
    expect(waitFor(at(NOW - ASK_MS, NOW + 30_000), NOW)).toBe(30_000)
    // While another session reads, look again soon; with a fresh reading, not before it is nearly due.
    expect(lookIn(at(NOW - ASK_MS, NOW + 30_000), NOW)).toBe(LOOK_MS)
    expect(lookIn(at(NOW - ASK_MS, NOW + 2_000), NOW)).toBe(2_000)
    expect(lookIn(at(NOW - 20_000, null), NOW)).toBe(null)
    expect(lookIn(at(NOW - 57_000, null), NOW)).toBe(3_000)
  })
})

describe('which asks are new', () => {
  const held = (over: Partial<BandAsks> = {}): BandAsks => ({ ctx: 'c', key: 'k', startedAt: NOW, beat: NOW, reading: null, seen: null, isHidden: false, ...over })
  const later = NOW + MINUTE

  test('in the first reading, only those asked since the session began', () => {
    const first: AskReading = { readAt: later, asks: [{ id: 3, at: null }, { id: 4, at: NOW - HOUR }, { id: 5, at: NOW }, { id: 6, at: NOW + 1 }, { id: 7, at: later + 1 }], isCut: false }
    const taken = take(held(), first, later)
    expect(taken.fresh).toBe(1)
    expect(taken.held.seen).toBe(7)
  })

  test('a reading from before the session began is drawn, and tells nothing about what is new', () => {
    const taken = take(held(), reading(NOW - 1, [4]), NOW)
    expect([taken.fresh, taken.held.seen, taken.held.reading?.asks.length]).toEqual([0, null, 1])
  })

  test('afterwards, those with a higher id than any seen, also once the list has been empty', () => {
    const start = held({ seen: 5, reading: reading(NOW, [4, 5]) })
    expect(take(start, reading(later, [4, 5]), later).fresh).toBe(0)
    expect(take(start, reading(later, [3, 5, 6, 8]), later).fresh).toBe(2)
    const emptied = take(start, reading(later, []), later).held
    expect(emptied.seen).toBe(5)
    expect(take(emptied, reading(later + 1, [5]), later + 1).fresh).toBe(0)
    expect(take(emptied, reading(later + 1, [6]), later + 1).fresh).toBe(1)
  })

  test('what appears behind a cut list is not known to be new', () => {
    const start = held({ seen: 5, reading: reading(NOW, [4, 5], { isCut: true }) })
    const taken = take(start, reading(later, [5, 6]), later)
    expect([taken.fresh, taken.held.seen]).toEqual([0, 6])
  })

  test('an older reading does not replace a newer one, unless the newer one is from a future the clock has left', () => {
    const start = held({ seen: 6, reading: reading(later, [6]) })
    expect(take(start, reading(NOW, [5]), later).held).toBe(start)
    expect(take(start, reading(NOW, [5]), NOW).held.reading?.readAt).toBe(NOW)
  })

  test('a hidden band stays hidden until an ask is new', () => {
    const start = held({ seen: 5, reading: reading(NOW, [5]), isHidden: true })
    expect(take(start, reading(later, [5]), later).held.isHidden).toBe(true)
    expect(take(start, reading(later, [5, 6]), later).held.isHidden).toBe(false)
  })
})

describe('the words', () => {
  test('of the band', () => {
    const at = (...times: (number | null)[]): AskReading => ({ readAt: NOW, asks: times.map((one, index) => ({ id: index + 1, at: one })), isCut: false })
    expect(bandText(at(), NOW)).toBe(null)
    expect(bandText(at(NOW - 2 * DAY), NOW)).toBe('1 open ask, waiting 2d')
    expect(bandText(at(NOW), NOW)).toBe('1 open ask, just asked')
    // The oldest by its time, whatever the order.
    expect(bandText(at(NOW - HOUR, NOW - 3 * DAY, null), NOW)).toBe('3 open asks, the oldest waiting 3d')
    expect(bandText(at(null), NOW)).toBe('1 open ask')
    expect(bandText({ ...at(NOW - HOUR), readAt: NOW - 2 * ASK_MS }, NOW)).toBe('1 open ask, waiting 1h')
    expect(bandText({ ...at(NOW - HOUR), readAt: NOW - 12 * MINUTE }, NOW)).toBe('1 open ask, waiting 1h · read 12m ago')
    const many = { readAt: NOW, asks: manyAsks(1000, NOW).map((_, index) => ({ id: index + 1, at: NOW - DAY })), isCut: true }
    expect(bandText(many, NOW)).toBe('at least 1,000 open asks, the oldest waiting 1d')
  })

  test('of the toast', () => {
    expect(toastText(1)).toBe('A new ask is waiting: /ledger needs')
    expect(toastText(3)).toBe('3 new asks are waiting: /ledger needs')
  })
})
