// Several sessions over one ledger, from the inside of one of them: the others are played by writing to the shared store
// what they would have written. The kit mounts one session per test.
import { describe, expect, test } from 'claude-code/testing'

import { ASK_MS, keyFor } from '../hooks/asks'
import { DAY, HOUR, KEY, LOCKED, NOW, PATH, ask, band, begin, count, end, entry, manyAsks, ok, put, refused, shared, world } from './asks-data'

const OLD_ASK = ask(4, 'fence', NOW - DAY)

describe('one session reads for all on the same ledger', () => {
  test('what another session read a moment ago is drawn, and the ledger is not asked', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK] })
    put(it, await KEY(), entry(NOW - 10_000, [[4, NOW - DAY], [9, NOW - HOUR]]))
    await begin($, it)
    expect(count(it, 'questions')).toBe(0)
    for (const surface of ['terminal', 'desktop'] as const) expect(await band($, surface)).toBe('? 2 open asks, the oldest waiting 1d')
  })

  test('as long as another session reads every interval, this one never does', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK] })
    const key = await KEY()
    put(it, key, entry(NOW - 10_000, [[4, NOW - DAY]]))
    await begin($, it)
    for (let minute = 1; minute <= 20; minute += 1) {
      await it.clock.advance(50_000)
      put(it, key, entry(it.clock.now(), [[4, NOW - DAY]]))
      await it.clock.advance(10_000)
    }
    expect(count(it, 'questions')).toBe(0)
    expect(it.written).toEqual([])
  })

  test('its own reading is shared: ids and times, when it was read, and no claim any more', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK, ask(9, 'gate', NOW - HOUR, { recorded_at: 'no time' })] })
    await begin($, it)
    expect(await shared(it)).toEqual(entry(NOW, [[4, NOW - DAY], [9, null]]))
    // Read once an interval, with one claim and one result written for each.
    await it.clock.advance(3 * ASK_MS)
    expect([count(it, 'questions'), it.written.length]).toEqual([4, 8])
    expect(count(it, 'doctor')).toBe(1)
  })

  test('while it reads, the claim is in the store, and it ends within an interval', async ($, on) => {
    let release = (): void => undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    const it = world(on, {
      reply: verb => (verb === 'questions' ? gate.then(() => ok({ questions: [OLD_ASK], limit: 1000, truncated: false })) : undefined),
    })
    await begin($, it)
    const claim = (await shared(it))?.claim
    expect(claim?.until).toBe(NOW + ASK_MS)
    expect(claim?.by).toMatch(/^[0-9a-f-]{36}$/)
    release()
    await it.clock.settle()
    expect(await shared(it)).toEqual(entry(NOW, [[4, NOW - DAY]]))
  })

  test('two that go for the claim at once: the one that loses draws the other\'s reading and asks nothing', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK] })
    const key = await KEY()
    let isFirst = true
    it.onStore = call => {
      if (call !== 'set' || !isFirst) return
      isFirst = false
      put(it, key, entry(null, null, { by: 'other', until: NOW + ASK_MS }))
    }
    await begin($, it)
    expect(count(it, 'questions')).toBe(0)
    expect((await shared(it))?.claim?.by).toBe('other')
    put(it, key, entry(it.clock.now(), [[4, NOW - DAY], [5, NOW - DAY]]))
    await it.clock.advance(6_000)
    expect(await band($)).toContain('2 open asks')
    expect(count(it, 'questions')).toBe(0)
  })

  test('another session is reading: what it finds is drawn within seconds, not at the next interval', async ($, on) => {
    const it = world(on)
    const key = await KEY()
    put(it, key, entry(null, null, { by: 'other', until: NOW + ASK_MS - 1_000 }))
    await begin($, it)
    expect(await band($)).toBeUndefined()
    await it.clock.advance(8_000)
    put(it, key, entry(it.clock.now(), [[4, NOW - DAY]]))
    await it.clock.advance(5_000)
    expect(await band($)).toBe('? 1 open ask, waiting 1d')
    expect(count(it, 'questions')).toBe(0)
  })

  test('a reading that falls due just after this session looked is replaced then, not an interval later', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK] })
    put(it, await KEY(), entry(NOW - ASK_MS + 3_000, []))
    await begin($, it)
    await it.clock.advance(2_999)
    expect(count(it, 'questions')).toBe(0)
    await it.clock.advance(1)
    expect(count(it, 'questions')).toBe(1)
  })

  test('waiting for others does not gather looks at the store', async ($, on) => {
    const it = world(on)
    const key = await KEY()
    put(it, key, entry(null, null, { by: 'other', until: NOW + ASK_MS }))
    await begin($, it)
    for (let step = 0; step < 10 * 6; step += 1) {
      await it.clock.advance(10_000)
      put(it, key, entry(null, null, { by: `other-${step}`, until: it.clock.now() + ASK_MS }))
    }
    // Every five seconds, and once an interval besides.
    expect(it.calls.length).toBeLessThan(10 * 13 + 5)
    expect(count(it, 'questions')).toBe(0)
  })
})

describe('when the session that reads is gone', () => {
  test('stopped in the middle of a read: another reads within two intervals, and not before the claim ends', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK] })
    put(it, await KEY(), entry(NOW - ASK_MS, [[4, NOW - DAY], [5, NOW - DAY]], { by: 'other', until: NOW + ASK_MS }))
    await begin($, it)
    expect(await band($)).toContain('2 open asks')
    await it.clock.advance(ASK_MS - 1)
    expect(count(it, 'questions')).toBe(0)
    await it.clock.advance(ASK_MS)
    expect(count(it, 'questions')).toBeGreaterThan(0)
    expect(await band($)).toContain('1 open ask,')
  })

  test('ended after a reading: another reads within two intervals of it', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK] })
    put(it, await KEY(), entry(NOW - 1_000, []))
    await begin($, it)
    await it.clock.advance(ASK_MS - 1_001)
    expect(count(it, 'questions')).toBe(0)
    await it.clock.advance(ASK_MS)
    expect(count(it, 'questions')).toBeGreaterThan(0)
  })

  test('whose read failed: it lets another go first, and the ledger is asked once an interval', async ($, on) => {
    const it = world(on, { asks: LOCKED })
    put(it, await KEY(), entry(NOW - 2 * ASK_MS, [[4, NOW - DAY]]))
    await begin($, it)
    expect(count(it, 'questions')).toBe(1)
    // What was shared stands for the others, under the claim of the read that failed.
    expect(await shared(it)).toMatchObject({ readAt: NOW - 2 * ASK_MS, asks: [[4, NOW - DAY]], claim: { until: NOW + ASK_MS } })
    expect(await band($)).toContain('1 open ask')
    await it.clock.advance(ASK_MS + 4_000)
    expect(count(it, 'questions')).toBe(1)
    await it.clock.advance(2_000)
    expect(count(it, 'questions')).toBe(2)
    await it.clock.advance(10 * ASK_MS)
    expect(count(it, 'questions')).toBeLessThan(13)
  })

  test('that ends gives its claim back, and what is shared stays', async ($, on) => {
    const never = new Promise<never>(() => undefined)
    let isStuck = false
    const it = world(on, { asks: [OLD_ASK], reply: verb => (isStuck && verb === 'questions' ? never : undefined) })
    await begin($, it)
    isStuck = true
    await it.clock.advance(ASK_MS)
    expect((await shared(it))?.claim?.until).toBe(NOW + 2 * ASK_MS)
    await end($)
    await it.clock.settle()
    expect(await shared(it)).toEqual(entry(NOW, [[4, NOW - DAY]]))
  })

  test('that ends before it ever read leaves nothing', async ($, on) => {
    const never = new Promise<never>(() => undefined)
    const it = world(on, { reply: verb => (verb === 'questions' ? never : undefined) })
    await begin($, it)
    expect(await shared(it)).toBeDefined()
    await end($)
    await it.clock.settle()
    expect(it.store.size).toBe(0)
  })

  test('that ends leaves another session\'s claim alone', async ($, on) => {
    const never = new Promise<never>(() => undefined)
    const it = world(on, { reply: verb => (verb === 'questions' ? never : undefined) })
    await begin($, it)
    const theirs = entry(null, null, { by: 'other', until: NOW + ASK_MS })
    put(it, await KEY(), theirs)
    await end($)
    await it.clock.settle()
    expect(await shared(it)).toEqual(theirs)
  })
})

describe('a claim lost during a read', () => {
  for (const [what, theirs, expected] of [
    ['another session has read since', entry(NOW + 1_000, [[4, NOW - DAY], [5, NOW - DAY]]), '2 open asks'],
    ['another session is reading', entry(null, null, { by: 'other', until: NOW + ASK_MS }), '1 open ask,'],
  ] as const) {
    test(`${what}: the store keeps its word, not this one's`, async ($, on) => {
      let release = (): void => undefined
      const gate = new Promise<void>(resolve => { release = resolve })
      const it = world(on, { reply: verb => (verb === 'questions' ? gate.then(() => ok({ questions: [OLD_ASK], limit: 1000, truncated: false })) : undefined) })
      await begin($, it)
      await it.clock.advance(2_000)
      put(it, await KEY(), theirs)
      release()
      await it.clock.settle()
      expect(await shared(it)).toEqual(theirs)
      expect(await band($)).toContain(expected)
    })
  }

  test('taken between the look and the write: the write does not land', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK] })
    const key = await KEY()
    const theirs = entry(NOW, [[4, NOW - DAY], [5, NOW - DAY]])
    let sets = 0
    it.onStore = call => {
      if (call === 'set') sets += 1
      if (call === 'set' && sets === 2) put(it, key, theirs)
    }
    await begin($, it)
    expect(sets).toBe(2)
    expect(await shared(it)).toEqual(theirs)
  })
})

describe('an entry that is not one', () => {
  for (const [what, value] of [
    ['damaged', { v: 1, readAt: NOW, asks: 'none' }],
    ['of an older form', [[4, NOW]]],
    ['of another version', { ...entry(NOW, [[4, NOW], [5, NOW]]), v: 2 }],
    ['read in the future', entry(NOW + DAY, [[4, NOW], [5, NOW]])],
    ['claimed until a far future', entry(null, null, { by: 'other', until: NOW + DAY })],
    ['claimed in an unknown form', { ...entry(null, null), claim: { session: 'other' } }],
  ] as const) {
    test(`${what} is not drawn, holds nobody up, and is written over by the next reading`, async ($, on) => {
      const it = world(on, { asks: [OLD_ASK] })
      put(it, await KEY(), value)
      await begin($, it)
      expect(count(it, 'questions')).toBe(1)
      expect(await band($)).toBe('? 1 open ask, waiting 1d')
      expect(await shared(it)).toEqual(entry(NOW, [[4, NOW - DAY]]))
    })
  }
})

describe('which ledger', () => {
  test('sessions on two ledgers never see each other\'s count, whatever their options say', async ($, on) => {
    // The options are the same, and empty: only what the ledger reports tells the two apart.
    const it = world(on, { asks: [OLD_ASK], pathOf: () => '/made-up/mine.db' })
    const theirs = entry(NOW, [[1, NOW], [2, NOW], [3, NOW]])
    put(it, await keyFor('/made-up/theirs.db'), theirs)
    await begin($, it)
    expect(await band($)).toBe('? 1 open ask, waiting 1d')
    expect(await shared(it, '/made-up/theirs.db')).toEqual(theirs)
    expect(await shared(it, '/made-up/mine.db')).toEqual(entry(NOW, [[4, NOW - DAY]]))
  })

  for (const [what, move] of [
    ['LEDGER_DB', { ledgerDb: '/made-up/second.db' }],
    ['the session\'s folder', { cwd: '/made-up/second' }],
  ] as const) {
    test(`${what} changes to another ledger: the first one's count is gone at once, and its asks are not new there`, async ($, on) => {
      const it = world(on, { asks: [OLD_ASK] })
      it.pathOf = () => (it.ledgerDb !== undefined || it.cwd.endsWith('second') ? '/made-up/second.db' : PATH)
      await begin($, it)
      expect(await band($)).toContain('1 open ask')
      Object.assign(it, move)
      expect(await band($)).toBeUndefined()
      it.asks = [ask(40, 'gate', NOW - DAY), ask(41, 'shed', NOW - DAY)]
      await it.clock.advance(ASK_MS)
      expect(await band($)).toBe('? 2 open asks, the oldest waiting 1d')
      expect(it.toasts).toEqual([])
      expect((await shared(it, '/made-up/second.db'))?.asks?.length).toBe(2)
      expect((await shared(it))?.asks?.length).toBe(1)
    })
  }

  test('another folder on the same ledger keeps the count, the hide and what is new', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK] })
    await begin($, it)
    it.cwd = '/made-up/elsewhere'
    it.asks = [OLD_ASK, ask(5, 'gate', NOW + 1)]
    await it.clock.advance(ASK_MS)
    expect(await band($)).toContain('2 open asks')
    expect(it.toasts).toEqual(['A new ask is waiting: /ledger needs'])
  })

  test('the ledger changes while it is being read: that answer is not drawn, and not shared under the first one\'s key', async ($, on) => {
    let release = (): void => undefined
    const gate = new Promise<void>(resolve => { release = resolve })
    let isHeld = true
    const it = world(on, {
      asks: [ask(40, 'gate', NOW - DAY), ask(41, 'shed', NOW - DAY)],
      reply: verb => (verb === 'questions' && isHeld ? gate.then(() => ok({ questions: [OLD_ASK], limit: 1000, truncated: false })) : undefined),
    })
    it.pathOf = () => (it.ledgerDb ?? PATH)
    await begin($, it)
    it.ledgerDb = '/made-up/second.db'
    isHeld = false
    release()
    await it.clock.settle()
    expect(await band($)).toBeUndefined()
    expect((await shared(it))?.asks ?? null).toBe(null)
    await it.clock.advance(ASK_MS)
    expect(await band($)).toContain('2 open asks')
  })

  for (const [what, doctor] of [
    ['refuses to say', refused('refused', 'database is locked')],
    ['names no path', ok({ schema_version: 10 })],
    ['names a path that depends on the folder', ok({ path: 'ledger.db' })],
  ] as const) {
    test(`a ledger that ${what} which one it is: the session reads for itself and shares nothing`, async ($, on) => {
      const it = world(on, { asks: [OLD_ASK], reply: verb => (verb === 'doctor' ? doctor : undefined) })
      await begin($, it)
      await it.clock.advance(2 * ASK_MS)
      expect(await band($)).toContain('1 open ask')
      expect(count(it, 'questions')).toBe(3)
      expect(it.calls).toEqual([])
    })
  }
})

describe('what is written to the store', () => {
  /** Every key, string and number anywhere in a value. */
  function leaves(value: unknown): unknown[] {
    if (Array.isArray(value)) return value.flatMap(leaves)
    if (typeof value === 'object' && value !== null) return Object.entries(value).flatMap(([key, one]) => [key, ...leaves(one)])
    return [value]
  }

  test('is ids, times and a claim: nothing an ask says, no item, no name and no path', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK, ask(9, 'gate', NOW - HOUR)], actors: { 4: 'painter', 9: 'mason' }, ledgerDb: PATH })
    await begin($, it)
    it.asks = LOCKED
    await it.clock.advance(2 * ASK_MS)
    it.asks = [OLD_ASK, ask(9, 'gate', NOW - HOUR), ask(12, 'shed', NOW + 1)]
    await it.clock.advance(3 * ASK_MS)
    await end($)
    expect(it.written.length).toBeGreaterThan(5)
    for (const { key, value } of it.written) {
      expect(key).toMatch(/^asks-1:[0-9a-f]{64}$/)
      for (const leaf of leaves(value)) {
        if (typeof leaf === 'string') expect(leaf).toMatch(/^(v|readAt|asks|claim|by|until|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/)
        else expect(leaf === null || typeof leaf === 'number').toBe(true)
      }
      expect(`${key}${JSON.stringify(value)}`).not.toMatch(/fence|gate|shed|paint|mason|made-up|ledger/i)
    }
  })

  test('a list cut at fewer than it asked for is drawn here and not shared, since the entry could not say so', async ($, on) => {
    const it = world(on, { reply: verb => (verb === 'questions' ? ok({ questions: [OLD_ASK], limit: 1, truncated: true }) : undefined) })
    await begin($, it)
    expect(await band($)).toContain('at least 1 open ask')
    expect(it.store.size).toBe(0)
  })

  test('a list cut at a thousand is shared, and reads as cut for the others', async ($, on) => {
    const it = world(on, { asks: manyAsks(1001, NOW - DAY) })
    await begin($, it)
    expect((await shared(it))?.asks?.length).toBe(1000)
    await it.clock.advance(1_000)
    expect(await band($)).toContain('at least 1,000')
  })
})

describe('a store that does not answer', () => {
  const never = new Promise<never>(() => undefined)

  test('holds back neither the start nor later reads: the session reads for itself every interval', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK], onStore: () => never })
    // Resolves although the store never does.
    await begin($, it)
    await it.clock.advance(10_000)
    expect(await band($)).toContain('1 open ask')
    await it.clock.advance(5 * ASK_MS)
    expect(count(it, 'questions')).toBeGreaterThan(4)
    expect(count(it, 'questions')).toBeLessThan(8)
  })

  test('from the write on: the reading is drawn all the same, and later ones come', async ($, on) => {
    let sets = 0
    const it = world(on, { asks: [OLD_ASK] })
    it.onStore = call => {
      if (call !== 'set') return undefined
      sets += 1
      return sets > 1 ? never : undefined
    }
    await begin($, it)
    await it.clock.advance(10_000)
    expect(await band($)).toContain('1 open ask')
    await it.clock.advance(4 * ASK_MS)
    expect(count(it, 'questions')).toBeGreaterThan(2)
  })

  test('does not hold back the end of the session', async ($, on) => {
    let isStuck = false
    const it = world(on, { reply: verb => (verb === 'questions' ? never : undefined), onStore: () => (isStuck ? never : undefined) })
    await begin($, it)
    isStuck = true
    const before = it.calls.length
    // The clock stands still: were the end waiting for the store, this would never resolve.
    await end($)
    await it.clock.settle()
    expect(it.calls.length).toBeGreaterThan(before)
  })

  test('that refuses every call is read around', async ($, on) => {
    const it = world(on, { asks: [OLD_ASK], onStore: () => { throw new Error('the store is full') } })
    await begin($, it)
    await it.clock.advance(ASK_MS)
    expect(await band($)).toContain('1 open ask')
    expect(count(it, 'questions')).toBe(2)
  })
})

test('a look that hangs on something else is left behind after two intervals', async ($, on) => {
  let isStuck = true
  const it = world(on, { asks: [OLD_ASK], onCwd: () => (isStuck ? new Promise<never>(() => undefined) : undefined) })
  await begin($, it)
  isStuck = false
  await it.clock.advance(ASK_MS)
  expect(count(it, 'questions')).toBe(0)
  await it.clock.advance(ASK_MS)
  expect(count(it, 'questions')).toBe(1)
})

test('a ledger that never answers does not hold back the start, nor the reads of the next intervals', async ($, on) => {
  const never = new Promise<never>(() => undefined)
  let isStuck = true
  const it = world(on, { asks: [OLD_ASK], reply: () => (isStuck ? never : undefined) })
  await begin($, it)
  expect(await band($)).toBeUndefined()
  isStuck = false
  await it.clock.advance(3 * ASK_MS)
  expect(await band($)).toContain('1 open ask')
})
