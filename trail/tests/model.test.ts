import { describe, expect, test } from 'claude-code/testing'

import type { TrailKind, TrailTouch } from '../types'
import { isKeptHere, loadedOf } from '../hooks/loaded'
import { NO_TRAIL, OUTSIDE, PATH_FIELDS, ago, areasOf, bar, clean, cut, cutStart, mergeTouches, pathOf, placed, segmentOf, sift, tokens, under, without } from '../hooks/model'
import { BREAKDOWN, ROWS, editOf, readOf, row, use } from './engine'

function touch(path: string, kinds: TrailKind[] = ['read'], area = '/work/app', isAgentOnly = false): TrailTouch {
  return { path, kinds, area, areaName: area.slice(area.lastIndexOf('/') + 1), label: path, isAgentOnly }
}

describe('what is taken from a row', () => {
  test('the paths, the kinds and the counts', () => {
    const found = sift(ROWS)
    expect(found.touches).toEqual([
      { path: '/work/app/src/routes.ts', kinds: ['read'] },
      { path: '/work/app/src/server.ts', kinds: ['read', 'edited'] },
      { path: '/work/docs/guide/start.md', kinds: ['read'] },
      { path: '/work/notes.txt', kinds: ['read'] },
      { path: '/work/app', kinds: ['searched'] },
      { path: '/lib/kit/index.ts', kinds: ['read'] },
      { path: '/srv/data/table.csv', kinds: ['read'] },
    ])
    expect(found.shell).toBe(2)
    expect(found.others).toEqual([{ name: 'WebFetch', count: 1 }])
    expect(found.unnamed + found.unreadable).toBe(0)
  })

  test('no text, result, command or other argument is so much as read', () => {
    const touched: string[] = []
    const trap = (known: Record<string, unknown>, at: string): Record<string, unknown> =>
      new Proxy(known, {
        get: (target, key) => {
          if (typeof key === 'string' && !Object.hasOwn(target, key)) touched.push(`${at}.${key}`)
          return Reflect.get(target, key) as unknown
        },
      })
    const call = (tool: string, input: Record<string, unknown>): unknown => trap({ tool, isError: undefined, agentId: undefined, input: trap(input, `${tool}.input`) }, tool)
    const rows = [trap({ toolUses: [call('Read', { file_path: '/work/a.ts' }), call('Write', { file_path: '/work/b.ts' }), call('Bash', {}), call('WebFetch', {})] }, 'row')]
    expect(sift(rows).touches.map(one => one.path)).toEqual(['/work/a.ts', '/work/b.ts'])
    expect(touched).toEqual([])
  })

  test('of a file call only its own path field is looked at, also when that field is absent', () => {
    expect(Object.keys(PATH_FIELDS).sort()).toEqual(['Edit', 'Glob', 'Grep', 'NotebookEdit', 'Read', 'Write'])
    const others = ['file_path', 'notebook_path', 'path', 'pattern', 'glob', 'content', 'old_string', 'new_string', 'new_source', 'description']
    for (const [tool, { field }] of Object.entries(PATH_FIELDS)) {
      for (const isNamed of [true, false]) {
        const looked: string[] = []
        /** Holds `known`, and records a look at any field but those in `allowed`, or at the list of its fields. */
        const watched = (known: Record<string, unknown>, allowed: readonly string[]): Record<string, unknown> => {
          const look = (key: string | symbol): void => {
            if (!allowed.includes(String(key))) looked.push(String(key))
          }
          return new Proxy(known, {
            get: (target, key) => (look(key), Reflect.get(target, key) as unknown),
            has: (target, key) => (look(key), Reflect.has(target, key)),
            getOwnPropertyDescriptor: (target, key) => (look(key), Reflect.getOwnPropertyDescriptor(target, key)),
            ownKeys: target => (look('every field'), Reflect.ownKeys(target)),
          })
        }
        // Every other field holds a full path, so one that was taken would be listed.
        const input: Record<string, unknown> = Object.fromEntries(others.filter(one => one !== field).map(one => [one, `/work/not-this/${one}`]))
        if (isNamed) input[field] = '/work/this.ts'
        const call = watched({ tool, input: watched(input, [field]), result: '/work/not-this/result', text: '/work/not-this/text' }, ['tool', 'input', 'isError', 'agentId'])
        const found = sift([watched({ toolUses: [call], text: '/work/not-this/said' }, ['toolUses'])])
        expect([tool, isNamed, looked]).toEqual([tool, isNamed, []])
        expect([tool, found.touches.map(one => one.path), found.unnamed, found.unreadable]).toEqual([tool, isNamed ? ['/work/this.ts'] : [], isNamed ? 0 : 1, 0])
      }
    }
  })

  test('a failed call is left out, whatever the tool', () => {
    const failed = { isError: true }
    const found = sift([row(readOf('/work/a.ts', failed), use('Bash', {}, failed), use('WebFetch', {}, failed), readOf('/work/b.ts'))])
    expect(found.touches.map(one => one.path)).toEqual(['/work/b.ts'])
    expect(found.shell).toBe(0)
    expect(found.others).toEqual([])
  })

  test('a file call with no full path is counted and not listed', () => {
    const found = sift([row(readOf('src/a.ts'), readOf('~/a.ts'), use('Read', {}), readOf('/work/a\nb.ts'), use('Grep', { pattern: 'x' }))])
    expect(found.touches).toEqual([])
    expect(found.unnamed).toBe(5)
  })

  test('a row or call of an unknown shape is skipped and counted', () => {
    const found = sift([null, 'text', { toolUses: 'none' }, { toolUses: [null, { tool: 7 }, { tool: '' }] }, { role: 'user' }, row(readOf('/work/a.ts'))])
    expect(found.touches.map(one => one.path)).toEqual(['/work/a.ts'])
    expect(found.unreadable).toBe(6)
    expect(sift('not a list').unreadable).toBe(1)
  })

  test('a tool named like an object member is only counted', () => {
    expect(sift([row(use('constructor'), use('__proto__'))]).others).toEqual([
      { name: '__proto__', count: 1 },
      { name: 'constructor', count: 1 },
    ])
  })

  test('the latest touch of a path is the last', () => {
    const found = sift([row(readOf('/work/a.ts'), readOf('/work/b.ts')), row(editOf('/work/a.ts'))])
    expect(found.touches.map(one => one.path)).toEqual(['/work/b.ts', '/work/a.ts'])
  })
})

describe('paths and areas', () => {
  test('a path is absolute, one spelling, with no control character', () => {
    expect(pathOf('/work//app/./src/../a.ts')).toBe('/work/app/a.ts')
    expect(pathOf('/')).toBe('/')
    expect(pathOf('C:\\work\\app\\a.ts')).toBe('C:/work/app/a.ts')
    for (const bad of ['a.ts', '', 7, undefined, '/work/\u202ea.ts', '/work/\u0007', `/${'a'.repeat(5000)}`]) expect(pathOf(bad)).toBeNull()
  })

  test('no hidden character that could change how a row reads', () => {
    // Soft hyphen, Arabic letter mark, zero-width space, non-joiner and joiner, the two direction marks, word joiner, byte order mark.
    for (const code of [0x00ad, 0x061c, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2060, 0xfeff]) {
      const hidden = String.fromCodePoint(code)
      const path = `/work/app/in${hidden}voice.ts`
      expect([code.toString(16), pathOf(path), clean(`in${hidden}voice`)]).toEqual([code.toString(16), null, 'in voice'])
      expect([sift([row(readOf(path))]).touches.length, sift([row(readOf(path))]).unnamed]).toEqual([0, 1])
    }
    expect(pathOf('/work/caf\u00e9/\u0645\u0644\u0641.ts')).toBe('/work/caf\u00e9/\u0645\u0644\u0641.ts')
  })

  test('a folder is not under one whose name it starts with', () => {
    expect(under('/work/app-copy/a.ts', '/work/app')).toBeNull()
    expect(under('/work/app/a.ts', '/work/app')).toBe('a.ts')
    expect(under('/a.ts', '/')).toBe('a.ts')
  })

  test('the repository, else the top folder, else outside', () => {
    expect(placed('/work/app/src/a.ts', { root: '/work/app', main: '/work/app' }, '/work')).toEqual({ area: '/work/app', areaName: 'app', label: 'src/a.ts' })
    expect(placed('/work/app-copy/src/a.ts', { root: '/work/app-copy', main: '/work/app' }, '/work')).toEqual({ area: '/work/app', areaName: 'app', label: 'src/a.ts (in app-copy)' })
    expect(placed('/work/docs/guide/a.md', null, '/work')).toEqual({ area: '/work/docs', areaName: 'docs', label: 'guide/a.md' })
    expect(placed('/work/a.txt', null, '/work')).toEqual({ area: '/work', areaName: 'work', label: 'a.txt' })
    expect(placed('/srv/a.csv', null, '/work')).toEqual({ area: '', areaName: OUTSIDE, label: '/srv/a.csv' })
    expect(placed('/srv/a.csv', null, null).area).toBe('')
  })

  test('areas are ranked by files read or edited; a searched place is no file', () => {
    const areas = areasOf([touch('/a/1', ['searched'], '/a'), touch('/a/2', ['searched'], '/a'), touch('/b/1', ['read'], '/b'), touch('/c/1', ['read'], '/c'), touch('/c/2', ['read', 'edited'], '/c')])
    expect(areas.map(one => [one.name, one.files, one.read, one.edited, one.searched])).toEqual([
      ['c', 2, 2, 1, 0],
      ['b', 1, 1, 0, 0],
      ['a', 0, 0, 0, 2],
    ])
    expect(areas[0]?.touches.map(one => one.path)).toEqual(['/c/2', '/c/1'])
  })

  test('two areas of one name are told apart', () => {
    expect(areasOf([touch('/x/app/1', ['read'], '/x/app'), touch('/y/app/1', ['read'], '/y/app')]).map(one => one.name)).toEqual(['app', 'app (2)'])
  })

  test('joining keeps every kind, and an agent alone only while it is alone', () => {
    const joined = mergeTouches([[touch('/a', ['edited'])], [touch('/a', ['read'], '/work/app', true), touch('/b', ['read'], '/work/app', true)]])
    expect(joined.map(one => [one.path, one.kinds, one.isAgentOnly])).toEqual([
      ['/a', ['read', 'edited'], false],
      ['/b', ['read'], true],
    ])
    expect(without(joined, [touch('/a')]).map(one => one.path)).toEqual(['/b'])
  })
})

describe('the segment', () => {
  test('nothing at zero, and nothing for searches alone', () => {
    expect(segmentOf(NO_TRAIL)).toBe('')
    expect(segmentOf({ ...NO_TRAIL, shell: 9, files: [touch('/work/app', ['searched'])] })).toBe('')
  })

  test('the top two areas, counted in files, then how many more', () => {
    const files = [touch('/c/1', ['read'], '/c'), touch('/a/1', ['read'], '/a'), touch('/a/2', ['read'], '/a'), touch('/b/1', ['read'], '/b'), touch('/d/1', ['read'], '/d')]
    expect(segmentOf({ ...NO_TRAIL, files: files.slice(1, 3) })).toBe('trail a 2 files')
    expect(segmentOf({ ...NO_TRAIL, files })).toBe('trail a 2 files, b 1, +2 areas')
  })

  test('a list known to be partial says so', () => {
    const trail = { ...NO_TRAIL, files: [touch('/a/1', ['read'], '/a')] }
    for (const why of [{ isPartial: true }, { isFailed: true }, { unreadable: 1 }, { unnamed: 1 }, { agentsUnread: 1 }]) {
      expect(segmentOf({ ...trail, ...why })).toBe('trail a 1 file (partial)')
    }
  })

  test('a long name is cut', () => {
    expect(segmentOf({ ...NO_TRAIL, files: [touch('/x', ['read'], `/${'n'.repeat(60)}`)] }).length).toBeLessThan(40)
  })
})

describe('the breakdown', () => {
  test('each kind of source, heaviest first, and nothing at zero', () => {
    const loaded = loadedOf(BREAKDOWN)
    expect(loaded?.used.map(one => one.name)).toEqual(['Messages', 'Memory files', 'System prompt', 'Skills'])
    expect(loaded?.onDemand).toBe(7000)
    expect(loaded?.memory.map(one => one.type)).toEqual(['Project', 'User'])
    expect(loaded?.skills?.list).toEqual([
      { name: 'draw-chart', source: 'plugin charts', tokens: 500 },
      { name: 'release', source: 'user', tokens: 400 },
    ])
    expect(loaded?.servers).toEqual([
      { name: 'tracker', tokens: 800, loaded: 1, onDemand: 1 },
      { name: 'mail', tokens: 0, loaded: 0, onDemand: 1 },
    ])
    expect(loaded?.agents).toEqual([{ name: 'reviewer', source: 'project', tokens: 150 }])
    expect(loaded?.messages?.total).toBe(40000)
    expect(loaded?.messages?.tools[0]).toEqual({ name: 'Read', tokens: 20000, calls: 500, results: 19500 })
    expect(loaded?.compactsAt).toBe(167000)
  })

  test('only a plain false says the drawing stays on this machine', () => {
    expect(isKeptHere({ ...BREAKDOWN, isPersistedOffBox: false })).toBe(true)
    for (const said of [true, undefined, null, 0, 'false']) expect(isKeptHere({ ...BREAKDOWN, isPersistedOffBox: said })).toBe(false)
    for (const none of [undefined, null, 'text', []]) expect(isKeptHere(none)).toBe(false)
  })

  test('an empty or unknown answer is no breakdown, and no threshold where the engine does not compact', () => {
    expect(loadedOf(undefined)).toBeNull()
    const bare = loadedOf({ autoCompactThreshold: 5, isAutoCompactEnabled: false })
    expect(bare?.compactsAt).toBeNull()
    expect(bare?.used).toEqual([])
    expect(bare?.skills).toBeNull()
    expect(bare?.messages).toBeNull()
  })
})

test('figures, bars, ages and cut words', () => {
  expect([0, 950, 1200, 9940, 9960, 14_400, 999_600, 1_000_000, 1_250_000].map(tokens)).toEqual(['0', '950', '1.2k', '9.9k', '10k', '14k', '1M', '1M', '1.3M'])
  expect([bar(0, 10, 10), bar(1, 1000, 10), bar(5, 10, 10), bar(10, 10, 10)]).toEqual(['', '█', '█████', '██████████'])
  expect([ago(0, 30_000), ago(0, 300_000), ago(0, 7_200_000), ago(0, 260_000_000)]).toEqual(['just now', '5m ago', '2h ago', '3d ago'])
  expect([cut('abcdef', 4), cutStart('abcdef', 4), cut('abc', 3)]).toEqual(['abc…', '…def', 'abc'])
  expect(clean('a\u0007b\u202e')).toBe('a b')
})
