// The shared store's cleanup, with other sessions at work in the same store.
import { describe, expect, test } from 'claude-code/testing'

import { AGE_MS, SESSIONS, tidy } from '../hooks/tidy'

type World = Parameters<typeof tidy>[0]

const NOW = 10 * AGE_MS
const OLD = NOW - AGE_MS - 1
const ZERO = { denied: 0, asked: 0, unattended: 0, byTool: [], deniedBy: [] }

/** One store in memory for every session, versioned as the engine's is. `between` runs after a versioned read, before the write that follows it. */
function shared(entries: [string, unknown][]) {
  const held = new Map(entries.map(([key, value], at) => [key, { value, version: at + 1 }]))
  let last = entries.length
  const world = { between: (_key: string): void => undefined, read: (_key: string): void => undefined }
  const write = (key: string, value: unknown) => {
    last += 1
    held.set(key, { value, version: last })
  }
  const version = (key: string) => held.get(key)?.version ?? 0
  const $ = {
    clock: { now: async () => NOW },
    store: {
      keys: async () => [...held.keys()],
      get: async (key: string, options?: { isVersioned: true }) => {
        const value = held.get(key)?.value
        if (options === undefined) {
          world.read(key)
          return value
        }
        const read = { value, version: version(key) }
        world.between(key)
        return read
      },
      set: async (key: string, value: unknown, options?: { ifVersion: number }) => {
        if (options !== undefined && options.ifVersion !== version(key)) return { isSet: false, version: version(key) }
        write(key, value)
        return options === undefined ? undefined : { isSet: true, version: version(key) }
      },
      delete: async (key: string, options?: { ifVersion: number }) => {
        if (options !== undefined && options.ifVersion !== version(key)) return { isDeleted: false, version: version(key) }
        held.delete(key)
        return options === undefined ? undefined : { isDeleted: true, version: 0 }
      },
    },
  } as unknown as World
  return { $, held, world, write }
}

/** As many tallies written a moment ago as make the store hold `size` with the ones given. */
function filled(size: number, ...given: [string, unknown][]): [string, unknown][] {
  return [...given, ...Array.from({ length: size - given.length }, (_, at): [string, unknown] => [`new-${at}`, { ...ZERO, at: NOW - 1 }])]
}

/** Tallies all old enough to go, `old-0` written longest ago. */
function olds(size: number): [string, unknown][] {
  return Array.from({ length: size }, (_, at): [string, unknown] => [`old-${at}`, { ...ZERO, at: OLD - size + at }])
}

/** The same store for a session whose list of keys, once taken, reaches it only after `meanwhile` is through. */
function afterList($: World, meanwhile: () => unknown): World {
  const keys = async () => {
    const listed = await $.store.keys()
    await meanwhile()
    return listed
  }
  return { ...$, store: { ...$.store, keys } }
}

/** The same store for a session that has made its pick, and reads the first of it again only after `meanwhile` is through. */
function afterPick($: World, meanwhile: () => unknown): World {
  let isHeld = true
  const get = async (key: string, options?: { isVersioned: true }) => {
    if (options === undefined) return $.store.get(key)
    if (isHeld) {
      isHeld = false
      await meanwhile()
    }
    return $.store.get(key, options)
  }
  return { ...$, store: { ...$.store, get } } as unknown as World
}

const inTime = () => false

describe('the cleanup', () => {
  test('removes the ones written longest ago, whatever their place in the store, and only down to the cap', async () => {
    const { $, held } = shared(filled(SESSIONS + 2, ['old-c', { ...ZERO, at: OLD }], ['old-a', { ...ZERO, at: OLD - 2 }], ['old-b', { ...ZERO, at: OLD - 1 }]))
    await tidy($, 'own', inTime)
    expect(held.size).toBe(SESSIONS)
    expect(held.has('old-a')).toBe(false)
    expect(held.has('old-b')).toBe(false)
    expect(held.has('old-c')).toBe(true)
  })

  test('removes nothing under the cap, nothing young past it, and never its own session\'s', async () => {
    const under = shared(filled(SESSIONS, ['old', { ...ZERO, at: OLD }]))
    await tidy(under.$, 'own', inTime)
    expect(under.held.has('old')).toBe(true)

    const months = shared(Array.from({ length: SESSIONS - 100 }, (_, at): [string, unknown] => [`old-${at}`, { ...ZERO, at: OLD }]))
    await tidy(months.$, 'own', inTime)
    expect(months.held.size).toBe(SESSIONS - 100)

    const young = shared(filled(SESSIONS + 5, ['month', { ...ZERO, at: NOW - AGE_MS }]))
    await tidy(young.$, 'own', inTime)
    expect(young.held.size).toBe(SESSIONS + 5)

    const own = shared(filled(SESSIONS + 1, ['own', { ...ZERO, at: OLD }]))
    await tidy(own.$, 'own', inTime)
    expect(own.held.has('own')).toBe(true)
  })

  test('gives a tally without a time the present one, and leaves what it cannot read', async () => {
    const other = { version: 9, at: OLD }
    const { $, held } = shared(filled(SESSIONS + 2, ['untimed', { ...ZERO, denied: 2 }], ['other', other]))
    await tidy($, 'own', inTime)
    expect(held.get('untimed')?.value).toEqual({ ...ZERO, denied: 2, at: NOW })
    expect(held.get('other')?.value).toEqual(other)
    expect(held.size).toBe(SESSIONS + 2)
  })

  test('two sessions at once remove the same ones, and no more', async () => {
    const olds = Array.from({ length: 6 }, (_, at): [string, unknown] => [`old-${at}`, { ...ZERO, at: OLD }])
    const { $, held } = shared(filled(SESSIONS + 3, ...olds))
    await Promise.all([tidy($, 'one', inTime), tidy($, 'two', inTime)])
    expect(held.size).toBe(SESSIONS)
    expect([...held.keys()].filter(key => key.startsWith('old-'))).toEqual(['old-3', 'old-4', 'old-5'])
  })

  test('one that lists the store before another removes the first keeps to the cap with it', async () => {
    const { $, held } = shared(olds(SESSIONS + 2))
    let tell = () => {}
    const isFirstGone = new Promise<void>(resolve => {
      tell = resolve
    })
    const second = tidy(afterList($, () => isFirstGone), 'two', inTime)
    // The first session removes one, then waits until the second is through before it goes on to its next.
    const remove = async (key: string, options: { ifVersion: number }) => {
      const answer = await $.store.delete(key, options)
      tell()
      await second
      return answer
    }
    await tidy({ ...$, store: { ...$.store, delete: remove } } as unknown as World, 'one', inTime)
    await second
    expect(held.size).toBe(SESSIONS)
    expect(held.has('old-1')).toBe(false)
    expect(held.has('old-2')).toBe(true)
  })

  test('three that list the store before any of them removes keep to the cap', async () => {
    const { $, held } = shared(olds(SESSIONS + 3))
    const two = afterList($, () => tidy($, 'three', inTime))
    await tidy(afterList($, () => tidy(two, 'two', inTime)), 'one', inTime)
    expect(held.size).toBe(SESSIONS)
  })

  test('one whose own tally is among the oldest picks the same ones as another, whichever is through first', async () => {
    const ownWaits = shared(olds(SESSIONS + 2))
    await tidy(afterPick(ownWaits.$, () => tidy(ownWaits.$, 'other', inTime)), 'old-0', inTime)
    expect(ownWaits.held.size).toBe(SESSIONS)

    const otherWaits = shared(olds(SESSIONS + 2))
    await tidy(afterPick(otherWaits.$, () => tidy(otherWaits.$, 'old-0', inTime)), 'other', inTime)
    expect(otherWaits.held.size).toBe(SESSIONS)
  })

  test('removes nothing when so many are gone by the time it reads that the cap is not reached', async () => {
    const { $, held } = shared(olds(SESSIONS + 2))
    const gone = () => ['old-0', 'old-1', 'old-2'].forEach(key => held.delete(key))
    await tidy(afterList($, gone), 'own', inTime)
    expect(held.size).toBe(SESSIONS - 1)
  })

  test('what it cannot read stays, and counts as held', async () => {
    const { $, held } = shared([['newer form', { version: 9, at: OLD }], ['empty', null], ...olds(SESSIONS)])
    await tidy($, 'own', inTime)
    expect(held.size).toBe(SESSIONS)
    expect(held.has('newer form')).toBe(true)
    expect(held.has('empty')).toBe(true)
    expect(held.has('old-1')).toBe(false)
  })

  test('removes no other one for a pick that was written or is gone meanwhile', async () => {
    const refused = shared(olds(SESSIONS + 2))
    refused.world.between = key => {
      if (key === 'old-0') refused.write(key, { ...ZERO, at: NOW })
    }
    await tidy(refused.$, 'own', inTime)
    expect(refused.held.size).toBe(SESSIONS + 1)
    expect(refused.held.has('old-0')).toBe(true)
    expect(refused.held.has('old-2')).toBe(true)

    const gone = shared(olds(SESSIONS + 2))
    await tidy(afterPick(gone.$, () => gone.held.delete('old-0')), 'own', inTime)
    expect(gone.held.size).toBe(SESSIONS)
    expect(gone.held.has('old-2')).toBe(true)
  })

  test('a pick that carries another time when it is read again stays, also when that time is old', async () => {
    const { $, held, write } = shared(olds(SESSIONS + 1))
    await tidy(afterPick($, () => write('old-0', { ...ZERO, at: OLD })), 'own', inTime)
    expect(held.has('old-0')).toBe(true)
    expect(held.size).toBe(SESSIONS + 1)
  })

  test('a tally its session writes just before it is read again stays', async () => {
    const { $, held, world, write } = shared(filled(SESSIONS + 1, ['old', { ...ZERO, at: OLD }]))
    world.read = key => {
      if (key === 'new-0') write('old', { ...ZERO, denied: 5, at: NOW })
    }
    await tidy($, 'own', inTime)
    expect(held.get('old')?.value).toMatchObject({ denied: 5 })
  })

  test('a tally its session writes just before it would go, or be given a time, stays as written', async () => {
    const { $, held, world, write } = shared(filled(SESSIONS + 1, ['old', { ...ZERO, at: OLD }], ['untimed', ZERO]))
    world.between = key => write(key, { ...ZERO, denied: 5, at: NOW - 7 })
    await tidy($, 'own', inTime)
    expect(held.get('old')?.value).toMatchObject({ denied: 5, at: NOW - 7 })
    expect(held.get('untimed')?.value).toMatchObject({ denied: 5, at: NOW - 7 })
  })

  test('stops where it is once it is late', async () => {
    const { $, held } = shared(filled(SESSIONS + 1, ['old', { ...ZERO, at: OLD }]))
    await tidy($, 'own', () => true)
    expect(held.has('old')).toBe(true)
  })
})
