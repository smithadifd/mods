import { describe, expect, test } from 'claude-code/testing'

import { MAX_AGE_MS, STALE_MS, isPastAge, isStale, keyOf, parseReading, toStored } from '../hooks/reading'
import { AT_REST, DAY, MINUTE, NOW } from './world'

const KEY = 'reading:session-a'
const FULL = { ...AT_REST, effort: 'high' }

const without = (field: string) => Object.fromEntries(Object.entries(FULL).filter(([name]) => name !== field))

describe('the parser', () => {
  test('reads a whole reading, and one with only what every reading has', () => {
    expect(parseReading(KEY, FULL)).toStrictEqual({ ...FULL, sessionId: 'session-a' })
    const least = { version: 1, folder: 'C:\\work', lastActivityAt: NOW - MINUTE, writtenAt: NOW }
    expect(parseReading(KEY, least)).toStrictEqual({ ...least, sessionId: 'session-a' })
  })

  test('takes every state, every effort level and an effort given as a number', () => {
    for (const state of ['busy', 'waiting', 'idle']) expect(parseReading(KEY, { ...FULL, state })?.state).toBe(state)
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max', 40]) {
      expect(parseReading(KEY, { ...FULL, effort })?.effort).toBe(effort)
    }
  })

  test('drops a reading of any other version', () => {
    for (const version of [0, 2, '1', null]) expect(parseReading(KEY, { ...FULL, version })).toBeNull()
  })

  test('drops a reading without its version, folder or either time', () => {
    for (const field of ['version', 'folder', 'lastActivityAt', 'writtenAt']) {
      expect(parseReading(KEY, without(field)), field).toBeNull()
    }
  })

  test('drops a reading with a field it does not know', () => {
    expect(parseReading(KEY, { ...FULL, note: 'hello' })).toBeNull()
    expect(parseReading(KEY, { ...FULL, toString: 'hello' })).toBeNull()
  })

  test('drops a reading when any one field is not of its kind', () => {
    const wrong: Record<string, unknown[]> = {
      folder: ['work/garden', '', './garden', '/work\ngarden', `/${'a'.repeat(4096)}`, 7],
      model: ['', 'model\u001b[31m', 'm'.repeat(201), 7],
      effort: ['High', 'extreme', '', Number.NaN, null],
      tokens: [-1, 1.5, 2 ** 53, '42000', null],
      window: [0, -1, 1.5, 2 ** 53, '200000', null],
      state: ['Busy', 'done', '', null],
      costEstimateUsd: [-0.01, '0.75', Number.POSITIVE_INFINITY, null],
      lastActivityAt: [-1, 1.5, 2 ** 53, '2030-01-15T12:00:00.000Z', null],
      writtenAt: [NOW + 0.5, 2 ** 53, '2030-01-15T12:00:00.000Z', null],
    }
    for (const [field, values] of Object.entries(wrong)) {
      for (const value of values) {
        expect(parseReading(KEY, { ...FULL, [field]: value }), `${field}: ${String(value)}`).toBeNull()
      }
    }
  })

  test('drops a folder or a model with a control character, the ends of both ranges included', () => {
    for (const code of [0x00, 0x0a, 0x1b, 0x1f, 0x7f, 0x80, 0x9b, 0x9f]) {
      const mark = String.fromCharCode(code)
      const name = `character ${code.toString(16)}`
      expect(parseReading(KEY, { ...FULL, folder: `/work${mark}garden` }), `folder, ${name}`).toBeNull()
      expect(parseReading(KEY, { ...FULL, model: `model${mark}a` }), `model, ${name}`).toBeNull()
    }
  })

  test('takes the characters next to the control ones, the longest folder and model, and the largest count', () => {
    for (const [field, value] of [
      ['folder', '/work/garden shed'],
      ['folder', '/work/garden~'],
      ['folder', '/work/garden\u00a0shed'],
      ['folder', `/${'a'.repeat(4095)}`],
      ['model', 'model ~\u00a0a'],
      ['model', 'm'.repeat(200)],
      ['tokens', 2 ** 53 - 1],
    ] as const) {
      expect(parseReading(KEY, { ...FULL, [field]: value })?.[field], field).toBe(value)
    }
  })

  test('takes a folder in every form of a full path: from the root, from a drive, or on a network share', () => {
    for (const folder of [
      '/work/garden',
      'A:\\work',
      'Z:\\work',
      'a:\\work',
      'z:\\work',
      'A:/work',
      'z:/work',
      '\\\\shed\\garden',
    ]) {
      expect(parseReading(KEY, { ...FULL, folder })?.folder, folder).toBe(folder)
    }
  })

  test('drops a folder that only looks like a full path, or has one behind other text', () => {
    for (const folder of [
      'C:',
      'C:work',
      '1:\\work',
      '1:/work',
      '_:\\work',
      ':/work',
      'CC:\\work',
      '\\work',
      'see /work/garden',
      'see C:\\work',
      'see \\\\shed\\garden',
    ]) {
      expect(parseReading(KEY, { ...FULL, folder }), folder).toBeNull()
    }
  })

  test('drops an activity later than the write', () => {
    expect(parseReading(KEY, { ...FULL, lastActivityAt: NOW + 1 })).toBeNull()
  })

  test('drops what is no object', () => {
    for (const value of [undefined, null, 'busy', 7, true, [], [FULL]]) expect(parseReading(KEY, value)).toBeNull()
  })

  test('drops a reading under a key that is not a session id behind the prefix', () => {
    for (const key of ['session-a', 'reading:', 'other:session-a', 'Reading:session-a', 'reading:a b', 'reading:a\n']) {
      expect(parseReading(key, FULL), key).toBeNull()
    }
  })
})

describe('the writer', () => {
  test('writes what the parser reads back', () => {
    const stored = toStored(FULL)
    expect(stored).toStrictEqual(FULL)
    expect(parseReading(KEY, JSON.parse(JSON.stringify(stored)))).toStrictEqual({ ...FULL, sessionId: 'session-a' })
  })

  test('leaves out a figure that is missing or not of its kind, and keeps the rest', () => {
    for (const [field, bad] of [
      ['model', ''],
      ['effort', 'extreme'],
      ['tokens', '42000'],
      ['window', 0],
      ['state', 'done'],
      ['costEstimateUsd', -1],
    ] as const) {
      expect(toStored({ ...FULL, [field]: undefined }), field).toStrictEqual(without(field))
      expect(toStored({ ...FULL, [field]: bad }), field).toStrictEqual(without(field))
    }
  })

  test('takes nothing it does not know', () => {
    expect(toStored({ ...FULL, prompt: 'hello' } as never)).toStrictEqual(FULL)
  })

  test('writes nothing without a full folder path or a time', () => {
    for (const field of ['folder', 'lastActivityAt', 'writtenAt']) {
      expect(toStored({ ...FULL, [field]: undefined }), field).toBeNull()
    }
    expect(toStored({ ...FULL, folder: 'garden' })).toBeNull()
    for (const field of ['lastActivityAt', 'writtenAt']) {
      expect(toStored({ ...FULL, [field]: 2 ** 53 }), `${field}: 2 ** 53`).toBeNull()
    }
  })

  test('has a key for a plain session id only', () => {
    expect(keyOf('0a1b-2c')).toBe('reading:0a1b-2c')
    for (const id of ['', 'a b', 'a/b', 'a\n', 'a'.repeat(129), undefined, 7]) expect(keyOf(id)).toBeNull()
  })
})

describe('age', () => {
  test('a reading is stale once three intervals have passed since it was written, whatever its activity', () => {
    const reading = parseReading(KEY, { ...FULL, lastActivityAt: NOW - DAY })
    if (reading === null) throw new Error('the reading does not parse')
    expect(STALE_MS).toBe(3 * MINUTE)
    expect(isStale(reading, NOW + 3 * MINUTE)).toBe(false)
    expect(isStale(reading, NOW + 3 * MINUTE + 1)).toBe(true)
  })

  test('any session may remove a value only once a day has passed since its write', () => {
    expect(MAX_AGE_MS).toBe(DAY)
    expect(isPastAge(FULL, NOW + DAY)).toBe(false)
    expect(isPastAge(FULL, NOW + DAY + 1)).toBe(true)
    expect(isPastAge({ version: 2, writtenAt: NOW }, NOW + DAY)).toBe(false)
    expect(isPastAge({ version: 2, writtenAt: NOW }, NOW + DAY + 1)).toBe(true)
  })

  test('a value with no readable time of writing has no known age', () => {
    for (const value of [undefined, null, 'old', [], {}, { writtenAt: '2020-01-01' }, { writtenAt: null }]) {
      expect(isPastAge(value, NOW + 365 * DAY)).toBe(false)
    }
  })
})
