import { describe, expect, test } from 'claude-code/testing'

import type { ListVerb } from '../types'
import { LedgerError, dataOf, isMissingDatabase, listData, parseCard, parseDecisions, parseDoctor, parseEvents, parseHits, parseItems, parseVerify } from '../hooks/cli'
import { headerOf, linksOf, readClaims, recordedStatus, reviewsOf, sessionsOf, specOf, stopOf, triedOf } from '../hooks/model'
import {
  LEDGER_0_9_0_CARD_HEDGE_STDOUT,
  LEDGER_0_9_0_CARD_NONE_STDOUT,
  LEDGER_0_9_0_CARD_POND_STDOUT,
  LEDGER_0_9_0_DECISIONS_STDOUT,
  LEDGER_0_9_0_DOCTOR_STDOUT,
  LEDGER_0_9_0_EMPTY_STDOUT,
  LEDGER_0_9_0_EXPORT_BEDS_STDOUT,
  LEDGER_0_9_0_EXPORT_POND_STDOUT,
  LEDGER_0_9_0_MISSING_DECISIONS_STDOUT,
  LEDGER_0_9_0_MISSING_DOCTOR_STDOUT,
  LEDGER_0_9_0_MISSING_QUERY_STDOUT,
  LEDGER_0_9_0_MISSING_READY_STDOUT,
  LEDGER_0_9_0_QUERY_STDOUT,
  LEDGER_0_9_0_READY_STDOUT,
  LEDGER_0_9_0_SEARCH_STDOUT,
  LEDGER_0_9_0_VERIFY_STDOUT,
} from './ledger-0.9.0'

// Each answer is what a real ledger 0.9.0 printed; the pane's own parsers read it.
function ran(stdout: string): { exitCode: number; stdout: string; stderr: string } {
  return { exitCode: 0, stdout, stderr: '' }
}

function thrown(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

// Every key a ledger 0.9.0 row carries, sorted: a key the ledger drops or adds fails here when the fixture is recaptured.
const READY_ROW_KEYS = ['claim', 'created_at', 'created_event_id', 'expired_holder', 'expires_at', 'item_id', 'owner', 'recorded_status', 'spec_version', 'state_event_id', 'status', 'title', 'type', 'updated_at']
const QUERY_ROW_KEYS = [...READY_ROW_KEYS, 'children_open', 'claim_age_seconds', 'parent_id', 'revision', 'stale_claim'].sort()

// The rows as the pane's own reader hands them to its parsers.
function rowsOf(verb: ListVerb, stdout: string): Record<string, unknown>[] {
  return (listData(verb, ran(stdout)) as { items: Record<string, unknown>[] }).items
}

describe('the list reads of a captured ledger 0.9.0', () => {
  const items = parseItems(listData('query', ran(LEDGER_0_9_0_QUERY_STDOUT)))
  const doctor = parseDoctor(listData('doctor', ran(LEDGER_0_9_0_DOCTOR_STDOUT)))

  test('every query and ready row carries exactly the keys a 0.9.0 row has', () => {
    for (const [verb, stdout, keys, count] of [['query', LEDGER_0_9_0_QUERY_STDOUT, QUERY_ROW_KEYS, 8], ['ready', LEDGER_0_9_0_READY_STDOUT, READY_ROW_KEYS, 3]] as const) {
      const rows = rowsOf(verb, stdout)
      expect(rows.length).toBe(count)
      for (const row of rows) expect(Object.keys(row).sort()).toEqual([...keys])
    }
  })

  test('a row names the version of its spec, or null when it has none', () => {
    expect(rowsOf('query', LEDGER_0_9_0_QUERY_STDOUT).map(row => [row.item_id, row.spec_version])).toEqual([
      ['beds', 1],
      ['fence', null],
      ['garden', null],
      ['hedge', null],
      ['paths', null],
      ['pond', null],
      ['seeds', null],
      ['shed', null],
    ])
    expect(rowsOf('ready', LEDGER_0_9_0_READY_STDOUT).map(row => row.spec_version)).toEqual([null, null, null])
  })

  test('query rows come through with their claim, their anchor and their open children', () => {
    expect(items.map(one => [one.id, one.status, one.claim, one.parentId ?? null, one.childrenOpen])).toEqual([
      ['beds', 'claimed', 'seat-a', 'garden', 0],
      ['fence', 'blocked', null, null, 0],
      ['garden', 'open', null, null, 1],
      ['hedge', 'open', null, null, 0],
      ['paths', 'closed', null, 'garden', 0],
      ['pond', 'open', 'seat-c', null, 0],
      ['seeds', 'closed', null, 'garden', 0],
      ['shed', 'claimed', 'seat-b', null, 0],
    ])
    expect(parseItems(listData('ready', ran(LEDGER_0_9_0_READY_STDOUT))).map(one => one.id)).toEqual(['garden', 'hedge', 'pond'])
  })

  test('a claim whose lease has ended already reads open in query, so the pane\'s own reading of claims changes nothing here', () => {
    expect(doctor.expiredClaims.map(one => [one.itemId, one.holder])).toEqual([['pond', 'seat-c']])
    expect(readClaims(items, doctor)).toEqual(items)
    // An older ledger calls the same row claimed; read with doctor's list it is the same row as here.
    const older = items.map(one => (one.id === 'pond' ? { ...one, status: 'claimed' } : one))
    expect(readClaims(older, doctor)).toEqual(items)
    expect(readClaims(older, null)).toEqual(older)
  })

  test('doctor names the database, the schema, a current index and no stale claim', () => {
    expect(doctor.path).toBe('/data/home.db')
    expect(doctor.schemaVersion).toBe(10)
    expect(doctor.search).toEqual({ status: 'current', behind: 0, severity: 'ok' })
    expect(doctor.staleClaims).toEqual([])
    expect('expiredUnread' in doctor).toBe(false)
  })

  test('decisions, search and verify', () => {
    expect(parseDecisions(listData('decisions', ran(LEDGER_0_9_0_DECISIONS_STDOUT))).map(one => [one.eventId, one.itemId, one.standing, one.who])).toEqual([[15, 'hedge', 'lean', 'Robin']])
    expect(parseHits(dataOf('search', ran(LEDGER_0_9_0_SEARCH_STDOUT))).map(one => [one.id, one.itemId, one.docType])).toEqual([['hedge:14', 'hedge', 'decision'], ['hedge', 'hedge', 'item'], ['hedge:15', 'hedge', 'decision']])
    expect(parseVerify(ran(LEDGER_0_9_0_VERIFY_STDOUT), 'now')).toEqual({ ok: true, events: 27, message: 'ok, 27 events', at: 'now' })
  })
})

describe('one item of a captured ledger 0.9.0', () => {
  test('a card with no open hand-off says so with a null hand_off', () => {
    for (const stdout of [LEDGER_0_9_0_CARD_HEDGE_STDOUT, LEDGER_0_9_0_CARD_POND_STDOUT]) {
      const data = dataOf('card', ran(stdout)) as Record<string, unknown>
      expect(Object.keys(data)).toContain('hand_off')
      expect(data.hand_off).toBe(null)
    }
  })

  test('the card\'s open question keeps its options and the event that asked it', () => {
    const card = parseCard(dataOf('card', ran(LEDGER_0_9_0_CARD_HEDGE_STDOUT)))
    expect(card.questions).toHaveLength(1)
    expect(card.questions[0]).toMatchObject({ askedEventId: 14, question: 'Hedge or wall?', recommendation: '' })
    expect(card.questions[0]?.options.map(one => one.label)).toEqual(['Hedge', 'Wall'])
  })

  test('a card that reads open and still names a holder is an ended claim, and its lease comes from the events', () => {
    const card = parseCard(dataOf('card', ran(LEDGER_0_9_0_CARD_POND_STDOUT)))
    const log = parseEvents(dataOf('export-item', ran(LEDGER_0_9_0_EXPORT_POND_STDOUT)))
    expect([card.status, card.claim, recordedStatus(card)]).toEqual(['open', 'seat-c', 'claimed'])
    const raw = JSON.parse(LEDGER_0_9_0_CARD_POND_STDOUT) as { data: { expires_at: string; recorded_status: string } }
    expect(recordedStatus(card)).toBe(raw.data.recorded_status)
    expect(headerOf(log.events, recordedStatus(card)).leaseEnds).toBe(raw.data.expires_at)
  })

  test('the item screen\'s sections come out of the events', () => {
    const log = parseEvents(dataOf('export-item', ran(LEDGER_0_9_0_EXPORT_BEDS_STDOUT)))
    expect(log).toMatchObject({ error: null, onItem: 11, decayed: 0 })
    expect(linksOf(log.events).map(one => [one.rel, one.target])).toEqual([['child-of', 'garden'], ['blocks', 'fence'], ['pr', 'https://github.com/example/garden/pull/7'], ['session', 'sess-made-up']])
    expect(sessionsOf(log.events).map(one => one.line)).toEqual(['claude --resume sess-made-up'])
    expect(specOf(log.events)).toMatchObject({ version: 1, size: 'S', bodyRecorded: true, acceptance: '- three beds stand' })
    expect(stopOf(log.events)).toMatchObject({ phase: 'build', refs: ['#7'] })
    expect(triedOf(log.events).map(one => one.what)).toEqual(['pine boards'])
    expect(reviewsOf(log.events).map(one => [one.round, one.verdict])).toEqual([[1, 'pass']])
  })
})

describe('what a captured ledger 0.9.0 refuses', () => {
  test('no matching rows is an answer with no rows', () => {
    expect(listData('query', ran(LEDGER_0_9_0_EMPTY_STDOUT))).toBe(null)
    // Doctor has no such answer: there it is a refusal like any other.
    expect(thrown(() => listData('doctor', ran(LEDGER_0_9_0_EMPTY_STDOUT))) instanceof LedgerError).toBe(true)
  })

  test('a database that is not there is told apart from an item that is not there', () => {
    expect(isMissingDatabase(thrown(() => listData('doctor', ran(LEDGER_0_9_0_MISSING_DOCTOR_STDOUT))))).toBe(true)
    expect(isMissingDatabase(thrown(() => listData('query', ran(LEDGER_0_9_0_MISSING_QUERY_STDOUT))))).toBe(true)
    expect(isMissingDatabase(thrown(() => listData('ready', ran(LEDGER_0_9_0_MISSING_READY_STDOUT))))).toBe(true)
    expect(isMissingDatabase(thrown(() => listData('decisions', ran(LEDGER_0_9_0_MISSING_DECISIONS_STDOUT))))).toBe(true)
    expect(isMissingDatabase(new LedgerError('query', 'missing_db', 'worded another way'))).toBe(true)
    const none = thrown(() => dataOf('card', ran(LEDGER_0_9_0_CARD_NONE_STDOUT)))
    expect(none instanceof LedgerError && none.code).toBe('not_found')
    expect(isMissingDatabase(none)).toBe(false)
  })

  test('an answer without its list is refused by name, never read as an empty ledger', () => {
    const cases: [ListVerb, unknown, string][] = [
      ['query', {}, 'the answer holds no list of items'],
      ['query', null, 'the answer holds no list of items'],
      ['query', { decisions: [] }, 'the answer holds no list of items'],
      ['ready', { items: { a: 1 } }, 'the answer holds no list of items'],
      ['decisions', { items: [] }, 'the answer holds no list of decisions'],
      ['doctor', null, 'the answer is not an object'],
      ['doctor', [], 'the answer is not an object'],
    ]
    for (const [verb, data, message] of cases) {
      const error = thrown(() => listData(verb, ran(JSON.stringify({ ok: true, data, error: null }))))
      expect(error instanceof LedgerError && [error.verb, error.code, error.message]).toEqual([verb, 'unreadable', message])
    }
  })
})
