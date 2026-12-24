import { describe, expect, test } from 'claude-code/testing'
import type { Engine, TestBody } from 'claude-code/testing'

import type { Trail, TrailPane } from '../types'
import { register } from '../hooks/register'
import { BREAKDOWN, FOOTER, MARKS, PANE, ROWS, SURFACES, TURN, editOf, endTurn, openPane, readOf, row, said, shellOf, use, world } from './engine'
import type { World } from './engine'

const START = { cwd: '/work', surface: 'terminal', isInteractive: true } as const

/** The trail in the session's state. */
function kept(is: World): NonNullable<World['trail']> {
  if (is.trail === null) throw new Error('the mod wrote no trail')
  return is.trail
}

const mountPane = ($: Engine, surface: (typeof SURFACES)[number], props: Record<string, unknown> = {}) => $.ui.mount({ ...PANE, props: { ...PANE.props, ...props }, surface })

/** Every string a mounted pane draws, in order. */
async function wordsIn(ui: Awaited<ReturnType<typeof mountPane>>): Promise<string> {
  const all = (await ui.findAll({ type: 'Text' })).map(one => one.text)
  const buttons = (await ui.findAll({ type: 'Button' })).map(one => one.text)
  return [...all, ...buttons].join('\n')
}

/** Every string the pane draws when it is drawn for the first time. */
async function wordsOf($: Engine, surface: (typeof SURFACES)[number], props: Record<string, unknown> = {}): Promise<string> {
  const ui = await mountPane($, surface, props)
  const words = await wordsIn(ui)
  await ui.unmount()
  return words
}

/** A path of the made-up session, whole or in part. */
const A_PATH = /\/work|\/srv|\/shared|src\/|guide\//

/** The module's hooks by event, for a test that calls one by itself. */
function hooksOf(): Map<string, (...of: unknown[]) => Promise<unknown>> {
  const hooks = new Map<string, (...of: unknown[]) => Promise<unknown>>()
  const chain = { catch: () => chain }
  const on = (event: string, ...of: unknown[]): typeof chain => {
    hooks.set(event, of.at(-1) as never)
    return chain
  }
  register(on as never, {})
  return hooks
}

async function footer($: Engine, surface: (typeof SURFACES)[number], modes: string[] = ['focus']): Promise<string> {
  const ui = await $.ui.mount({ ...FOOTER, surface, props: { modes } })
  const drawn = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
  await ui.unmount()
  return drawn
}

for (const surface of SURFACES) {
  describe(`on ${surface}`, () => {
    test('an empty session draws no segment, and a pane that says so', async ($, on) => {
      const { clock } = world(on, { rows: [], breakdown: undefined })
      await $.session.start(START)
      await endTurn($, clock)
      expect(await footer($, surface)).not.toContain('trail ')
      await openPane($, clock)
      const words = await wordsOf($, surface)
      expect(words).toContain('No file read or edited yet.')
      expect(words).toContain('The engine gives no context breakdown for this session yet.')
      for (const none of ['shell command', 'Before the last', 'would drop', ' 0 ']) expect(words).not.toContain(none)
    })

    test('the segment joins the row after what is there, once a turn has ended', async ($, on) => {
      const { clock } = world(on)
      await $.session.start(START)
      expect(await footer($, surface)).not.toContain('trail ')
      await endTurn($, clock)
      const drawn = await footer($, surface, ['focus', 'other mod'])
      expect(drawn).toBe('focus & other mod & trail app 2 files, docs 1, +3 areas')
    })

    test('areas inside and outside a repository, each with its files', async ($, on) => {
      const { clock } = world(on, { rows: [...ROWS, row(readOf('/work/app-copy/src/server.ts'))] })
      await openPane($, clock)
      const words = await wordsOf($, surface)
      expect(words).toMatch(/app +3 files.*3 read, 1 edited, 1 searched/)
      expect(words).toContain('src/server.ts (in app-copy)')
      expect(words).toMatch(/kit +1 file/)
      expect(words).toMatch(/docs +1 file/)
      expect(words).toContain('guide/start.md')
      expect(words).toMatch(/work +1 file/)
      expect(words).toMatch(/outside the session fol.* +1 file/)
      expect(words).toContain('/srv/data/table.csv')
      expect(words).toContain('Ranked by files touched, not by tokens.')
      expect(words).toContain('2 shell commands run. The files they touched are not listed.')
      expect(words).toContain('1 other tool call: WebFetch 1.')
    })

    test('each kind of source, with its tokens and where it came from', async ($, on) => {
      const { clock } = world(on)
      await openPane($, clock)
      const words = await wordsOf($, surface)
      expect(words).toContain("51k of 200k tokens, 25% (the engine's estimate)")
      expect(words).toMatch(/4\.2k +Project +\/work\/app\/CLAUDE\.md/)
      expect(words).toMatch(/1\.2k +User +\/shared\/rules\/CLAUDE\.md/)
      expect(words).toContain('2 of 3 in the listing, 900 tokens')
      expect(words).toMatch(/500 +plugin charts +draw-chart/)
      expect(words).toMatch(/800 +tracker +1 tool loaded, 1 on demand/)
      expect(words).toMatch(/0 +mail +1 on demand/)
      expect(words).toMatch(/150 +project +reviewer/)
      expect(words).toMatch(/20k +50% +Read +calls 500, results 20k/)
      expect(words).toMatch(/6k +15% +the model's own words/)
      expect(words).toContain('another 7k tokens load on demand')
    })

    test('what a compaction would drop', async ($, on) => {
      const { clock } = world(on, { rows: [...ROWS, row(use('Agent', {}, { agentId: 'helper' }))], agents: { helper: [row(readOf('/work/app/only-helper.ts'), shellOf())] } })
      await openPane($, clock)
      const words = await wordsOf($, surface)
      expect(words).toContain('about 41k tokens of messages')
      // The helper's file and command were never in the main conversation.
      expect(words).toContain('what was read from or written to 6 files, and the output of 2 shell commands')
      expect(words).toContain('compacts by itself at about 167k tokens')
    })

    test('a compaction dims what came before it, and a later touch brings a file back', async ($, on) => {
      const { world: is, clock } = world(on)
      const after = [row(readOf('/work/app/src/routes.ts'))]
      on('session.compact', () => ({ messages: after }) as never)
      // The turn's own end is never heard here: the rows the compaction ran over are enough.
      await $.session.compact({ trigger: 'auto', messages: ROWS } as never)
      await clock.settle()
      is.rows = after
      await openPane($, clock)

      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.find({ type: 'Text', text: /^Before the last compaction$/ }))?.text).toBe('Before the last compaction')
      expect((await ui.find({ type: 'Text', text: /routes\.ts/ }))?.props.dimColor).not.toBe(true)
      expect((await ui.find({ type: 'Text', text: /server\.ts/ }))?.props.dimColor).toBe(true)
      expect((await ui.find({ type: 'Text', text: /since the last compaction/ }))?.text).toContain('1 file since the last compaction')
      await ui.unmount()
      expect(await footer($, surface)).toContain('trail app 1 file')

      is.rows = [...after, row(editOf('/work/app/src/server.ts'))]
      await endTurn($, clock)
      const again = kept(is)
      expect(again.files.map(one => one.path)).toContain('/work/app/src/server.ts')
      expect(again.earlier.map(one => one.path)).not.toContain('/work/app/src/server.ts')
      expect(again.compactions).toBe(1)
    })

    test('paths are drawn only where the engine says the drawing stays on this machine', async ($, on) => {
      const { world: is, clock } = world(on)
      await openPane($, clock)
      const whole = await wordsOf($, surface)
      expect(whole).toContain('src/server.ts')
      expect(whole).toContain('/work/app/CLAUDE.md')
      expect(whole).not.toContain('by name only')

      for (const said of [true, undefined]) {
        is.breakdown = { ...BREAKDOWN, isPersistedOffBox: said }
        await openPane($, clock)
        const names = await wordsOf($, surface)
        expect(names).toContain('server.ts')
        expect(names).toContain('CLAUDE.md')
        expect(names).toContain('by name only')
        expect(names).not.toMatch(A_PATH)
      }

      // While a new answer is on its way, the last one no longer counts, and the drawing does not wait for ever.
      is.breakdown = BREAKDOWN
      await openPane($, clock)
      expect(await wordsOf($, surface)).toContain('src/server.ts')
      let answer = (): void => undefined
      is.hold = new Promise(resolve => {
        answer = resolve
      })
      await openPane($, clock)
      const drawing = wordsOf($, surface)
      await clock.settle()
      await clock.advance(1000)
      const waiting = await drawing
      expect(waiting).toContain('reading…')
      expect(waiting).toContain('Reading…')
      expect(waiting).toContain('server.ts')
      expect(waiting).not.toMatch(A_PATH)
      answer()
      await clock.settle()
      expect(await wordsOf($, surface)).toContain('src/server.ts')
      is.hold = null

      is.isUsageRefused = true
      await openPane($, clock)
      const refused = await wordsOf($, surface)
      expect(refused).not.toMatch(A_PATH)
      expect(refused).toContain('did not give its context breakdown')
      expect(refused).not.toContain('session-a')
    })

    test('an earlier yes draws no path: each drawing asks again, with no turn between', async ($, on) => {
      const { world: is, clock } = world(on)
      await openPane($, clock)
      const ui = await mountPane($, surface)
      const drawnWhen = async (change: Partial<World>): Promise<string> => {
        Object.assign(is, { breakdown: BREAKDOWN, isUsageRefused: false, hold: null }, change)
        const drawn = ui.redraw()
        await clock.settle()
        if (is.hold !== null) await clock.advance(1000)
        await drawn
        return wordsIn(ui)
      }
      const { isPersistedOffBox: _, ...silent } = BREAKDOWN
      const changes: [string, Partial<World>][] = [
        ['stored elsewhere', { breakdown: { ...BREAKDOWN, isPersistedOffBox: true } }],
        ['not said', { breakdown: silent }],
        ['no breakdown', { breakdown: undefined }],
        ['refused', { isUsageRefused: true }],
        ['too slow', { hold: new Promise(() => undefined) }],
      ]
      for (const [why, change] of changes) {
        const before = await drawnWhen({})
        expect([why, before.includes('src/server.ts'), before.includes('/work/app/CLAUDE.md'), before.includes('by name only')]).toEqual([why, true, true, false])
        const after = await drawnWhen(change)
        expect([why, after.match(A_PATH)?.[0]]).toEqual([why, undefined])
        // The breakdown read earlier is still drawn; only the paths are gone.
        expect(after).toContain('51k of 200k tokens')
        expect(after).toContain('server.ts')
        expect(after).toContain('by name only')
      }
      await ui.unmount()
    })

    test("a sub-agent's list at the engine's limit is said to be partial, and stays so from the cache", async ($, on) => {
      const rowsOf = (count: number): unknown[] => [...Array.from({ length: count - 1 }, () => said), row(readOf('/work/app/by-helper.ts'))]
      const { world: is, clock } = world(on, { rows: [row(readOf('/work/app/a.ts'), use('Agent', {}, { agentId: 'helper' }))], agents: { helper: rowsOf(4096) } })
      await openPane($, clock)
      expect(await wordsOf($, surface)).toContain('This list may be incomplete: the engine gave only the newest messages.')
      expect(await footer($, surface)).toContain('trail app 2 files (partial)')
      is.asked.length = 0
      await endTurn($, clock)
      expect(is.asked).not.toContainEqual({ agentId: 'helper' })
      expect(await wordsOf($, surface)).toContain('This list may be incomplete')

      is.agents.helper = rowsOf(4095)
      await openPane($, clock)
      const whole = await wordsOf($, surface)
      expect(whole).toContain('by-helper.ts')
      expect(whole).not.toContain('may be incomplete')
      expect(await footer($, surface)).not.toContain('(partial)')
    })

    test('a compaction that could not be read is said, and what was known of it stays', async ($, on) => {
      const { world: is, clock } = world(on, { rows: [row(readOf('/work/app/known.ts'))] })
      on('session.compact', () => ({ messages: [said] }) as never)
      await openPane($, clock)
      expect(await wordsOf($, surface)).not.toContain('before a compaction')
      is.isIdRefused = true
      await $.session.compact({ trigger: 'auto', messages: ROWS } as never)
      await clock.settle()
      const at = await wordsOf($, surface)
      expect(at).toContain('Files touched before a compaction may be missing')
      expect(at).toContain('The latest read failed.')
      expect(at).not.toContain('No file read or edited')

      // The next read is good, and what the compaction took is missing still.
      is.isIdRefused = false
      is.rows = [said]
      await endTurn($, clock)
      const later = await wordsOf($, surface)
      expect(later).toContain('Files touched before a compaction may be missing')
      expect(later).not.toContain('The latest read failed.')
      expect(kept(is).earlier.map(one => one.path)).toEqual(['/work/app/known.ts'])
      expect(kept(is).compactions).toBe(1)
    })

    test('no text, result, command or other argument reaches the state or the drawing', async ($, on) => {
      const agents = { helper: [row(readOf('/work/app/only-helper.ts'), shellOf())] }
      const { world: is, clock } = world(on, { rows: [...ROWS, row(use('Agent', { prompt: 'MARK-ARGUMENT' }, { agentId: 'helper' }))], agents, running: ['helper'] })
      on('session.compact', () => ({ messages: ROWS.slice(0, 2) }) as never)
      await openPane($, clock)
      await endTurn($, clock)
      const seen = [JSON.stringify(kept(is)), await wordsOf($, surface), await footer($, surface)]
      await $.session.compact({ trigger: 'manual', messages: ROWS } as never)
      await clock.settle()
      expect(kept(is).earlier.length).toBeGreaterThan(0)
      seen.push(JSON.stringify(kept(is)), await wordsOf($, surface), await footer($, surface))
      expect(seen[0]).toContain('/work/app/src/server.ts')
      for (const words of seen) for (const mark of [...MARKS, 'secret-plan', 'example.com']) expect(words).not.toContain(mark)
    })

    test('a search with no path leaves nothing of its pattern, even one that reads as a path', async ($, on) => {
      const { world: is, clock } = world(on, {
        rows: [row(readOf('/work/app/a.ts'), use('Grep', { pattern: '/work/app/sought-by-grep' }), use('Glob', { pattern: '/work/app/sought-by-glob/**' }))],
      })
      await openPane($, clock)
      const words = await wordsOf($, surface)
      for (const seen of [words, JSON.stringify(kept(is)), await footer($, surface)]) expect(seen.match(/sought-by-\w+/)?.[0]).toBeUndefined()
      expect(words).toContain('a.ts')
      expect(words).toContain('2 file calls named no full path')
      expect(kept(is).unnamed).toBe(2)
    })

    test('a long list folds and opens', async ($, on) => {
      const { clock } = world(on, { rows: [row(...Array.from({ length: 11 }, (_, at) => readOf(`/work/app/f${at}.ts`)))] })
      await openPane($, clock)
      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.find({ key: 'more-area-0' }))?.text.trim()).toBe('show 3 more paths')
      expect(await ui.find({ type: 'Text', text: /f0\.ts/ })).toBeUndefined()
      await ui.press({ key: 'more-area-0' })
      expect((await ui.find({ type: 'Text', text: /f0\.ts/ }))?.text).toContain('f0.ts')
      expect((await ui.find({ key: 'more-area-0' }))?.text.trim()).toBe('show fewer')
      await ui.press({ key: 'more-area-0' })
      expect(await ui.find({ type: 'Text', text: /f0\.ts/ })).toBeUndefined()
      await ui.unmount()
    })

    test('Refresh reads again', async ($, on) => {
      const { world: is, clock } = world(on, { rows: [] })
      await openPane($, clock)
      is.rows = [row(readOf('/work/app/new.ts'))]
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: /new\.ts/ })).toBeUndefined()
      await ui.press({ key: 'refresh' })
      expect((await ui.find({ type: 'Text', text: /new\.ts/ }))?.text).toContain('new.ts')
      expect(await ui.find({ type: 'Text', text: /reading/ })).toBeUndefined()
      await ui.unmount()
    })
  })
}

describe('what the mod leaves alone', () => {
  test('a tool call and its result pass unchanged', async ($, on) => {
    const { clock } = world(on)
    const got: unknown[] = []
    on('tool.call', (_, e) => {
      got.push(JSON.parse(JSON.stringify(e)))
      return { result: { stdout: 'one\ntwo', stderr: '' }, text: 'one\ntwo' } as never
    })
    await $.session.start(START)
    const made = await $.tool.call({ tool: 'Bash', command: 'ls -la', description: 'List' })
    await clock.settle()
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ tool: 'Bash', command: 'ls -la', description: 'List' })
    expect(Object.keys(got[0] as object).sort()).toEqual(['command', 'description', 'tool', 'tool_use_id'])
    expect(made).toEqual({ result: { stdout: 'one\ntwo', stderr: '' }, text: 'one\ntwo' })
  })

  test('it hooks no tool event, no row and no request', () => {
    const hooked: string[] = []
    const chain = { catch: () => chain }
    const on = (event: string): typeof chain => {
      hooked.push(event)
      return chain
    }
    register(on as never, {})
    expect([...new Set(hooked)].sort()).toEqual(['command.run', 'session.compact', 'session.end', 'session.start', 'turn.complete', 'ui.close', 'ui.render'])
  })

  test('a turn and a compaction give back what the engine answered', async ($, on) => {
    const { clock } = world(on)
    const result = { messages: [said], tokensBefore: 9, tokensAfter: 1 }
    on('session.compact', () => result as never)
    expect(await $.turn.complete(TURN)).toMatchObject({ text: TURN.answer })
    expect(await $.session.compact({ trigger: 'manual', messages: ROWS } as never)).toEqual(result)
    await clock.settle()
  })

  test('the breakdown is asked for in the form that sends no request, and only for an open pane', async ($, on) => {
    const { world: is, clock } = world(on)
    await endTurn($, clock)
    expect(is.asked).toEqual([{ id: 'session-a' }])
    await openPane($, clock)
    expect(is.asked.slice(1)).toEqual([{ id: 'session-a' }, { breakdown: 'summary' }])
    // A drawing asks once more, in the same form; the glance holds no path, so it asks nothing.
    is.asked.length = 0
    await wordsOf($, 'terminal')
    expect(is.asked).toEqual([{ breakdown: 'summary' }])
    await wordsOf($, 'desktop', { placement: 'widget' })
    expect(is.asked).toHaveLength(1)
  })

  test('a drawing with no path in it asks nothing', async ($, on) => {
    const { world: is, clock } = world(on, { rows: [], breakdown: undefined })
    await openPane($, clock)
    is.asked.length = 0
    expect(await wordsOf($, 'terminal')).not.toContain('by name only')
    expect(is.asked).toEqual([])
  })

  test('closing the pane is kept, so the breakdown is no longer asked for', async () => {
    const hooks = hooksOf()
    let pane = { shape: 'pane-2', value: { isOpen: true } as TrailPane }
    const engine = {
      state: {
        get: () => Promise.resolve({ value: pane, version: 1 }),
        set: (_: unknown, value: typeof pane) => {
          pane = value
          return Promise.resolve({ version: 2, isSet: true })
        },
      },
    }
    expect(await hooks.get('ui.close')?.(engine, { id: 'trail' }, (e: unknown) => Promise.resolve(e))).toEqual({ id: 'trail' })
    expect(pane.value.isOpen).toBe(false)
  })
})

describe('a compaction whose rows throw when read', () => {
  const after = { messages: [said] }
  /** Runs the hook by itself: rows that throw do not pass between a test and a module any other way. */
  async function compact(messages: unknown): Promise<Trail | undefined> {
    const values = new Map<string, unknown>()
    const engine = {
      state: {
        get: ({ key }: { key: string }) => Promise.resolve({ value: values.get(key), version: 1 }),
        set: ({ key }: { key: string }, value: unknown) => {
          values.set(key, value)
          return Promise.resolve({ version: 2, isSet: true })
        },
      },
      session: { id: () => Promise.resolve('session-a'), root: () => Promise.resolve('/work') },
      agent: { list: () => Promise.resolve([]) },
      vcs: { detect: () => Promise.resolve(null) },
    }
    // The compaction is done: the hook answers what the engine did, whatever the rows hold.
    expect(await hooksOf().get('session.compact')?.(engine, { trigger: 'auto', messages }, () => Promise.resolve(after))).toBe(after)
    await new Promise<void>(resolve => {
      let turns = 200
      const wait = (): void => {
        turns -= 1
        if (turns === 0 || values.has('trail')) resolve()
        else void Promise.resolve().then(wait)
      }
      wait()
    })
    return (values.get('trail') as { value: Trail } | undefined)?.value
  }

  test('one such row is skipped and said, and the others count', async () => {
    const bad = Object.defineProperty({ role: 'assistant' }, 'toolUses', {
      get: () => {
        throw new Error('gone')
      },
    })
    const trail = await compact([row(readOf('/work/app/a.ts')), bad, row(readOf('/work/app/b.ts'))])
    expect(trail?.earlier.map(one => one.path)).toEqual(['/work/app/a.ts', '/work/app/b.ts'])
    expect([trail?.isEarlierPartial, trail?.isFailed]).toEqual([true, false])
  })

  test('a list that throws leaves the hook its answer, and the trail says so', async () => {
    const list = Object.defineProperty([said], Symbol.iterator, {
      get: () => {
        throw new Error('gone')
      },
    })
    const trail = await compact(list)
    expect([trail?.isEarlierPartial, trail?.isFailed, trail?.compactions]).toEqual([true, true, 1])
  })
})

describe('reading the calls', () => {
  test('a sub-agent that refuses its rows is asked three times, then only after Refresh or a new pane', async ($, on) => {
    const { world: is, clock } = world(on, { rows: [row(readOf('/work/app/a.ts'), use('Agent', {}, { agentId: 'shy' }))] })
    const asks = async (turns: number): Promise<number> => {
      for (let turn = 0; turn < turns; turn += 1) await endTurn($, clock)
      const count = is.asked.filter(one => (one as { agentId?: string }).agentId === 'shy').length
      is.asked.length = 0
      return count
    }
    expect(await asks(6)).toBe(3)
    expect(kept(is).agentsUnread).toBe(1)

    await openPane($, clock)
    expect(await asks(0)).toBe(1)
    expect(await asks(6)).toBe(2)

    const ui = await mountPane($, 'terminal')
    await ui.press({ key: 'refresh' })
    await ui.unmount()
    expect(await asks(0)).toBe(1)

    // An answer ends the count: a refusal after it is the first again.
    is.agents.shy = [row(readOf('/work/app/b.ts'))]
    expect(await asks(3)).toBe(1)
    expect(kept(is).agentsUnread).toBe(0)
    delete is.agents.shy
    await $.turn.complete({ ...TURN, agentId: 'shy' })
    expect(await asks(6)).toBe(3)
  })

  test("a compaction over a sub-agent's cut or refused list says that files may be missing", async ($, on) => {
    const { world: is, clock } = world(on, { rows: [said], agents: { long: Array.from({ length: 4096 }, () => said) } })
    on('session.compact', () => ({ messages: [said] }) as never)
    for (const [agentId, isMissing] of [
      ['long', true],
      ['gone', true],
      ['short', false],
    ] as const) {
      is.agents.short = [said]
      await $.session.compact({ trigger: 'manual', messages: [row(use('Agent', {}, { agentId }))] } as never)
      await endTurn($, clock)
      expect([agentId, kept(is).isEarlierPartial, kept(is).isPartial]).toEqual([agentId, isMissing, false])
      await $.session.end({ reason: 'clear', sessionId: 'session-a', resume: { command: '' } } as never)
    }
  })

  test('a compaction that fails before the first read is still said after it', async ($, on) => {
    const { world: is, clock } = world(on, { isIdRefused: true })
    on('session.compact', () => ({ messages: [said] }) as never)
    await $.session.compact({ trigger: 'auto', messages: ROWS } as never)
    await clock.settle()
    is.isIdRefused = false
    await endTurn($, clock)
    expect([kept(is).session, kept(is).isEarlierPartial, kept(is).compactions]).toEqual(['session-a', true, 1])
  })

  test('a clear or a resume forgets which repository a folder is in', async ($, on) => {
    const { world: is, clock } = world(on, { rows: [row(readOf('/lib/kit/index.ts'))] })
    await endTurn($, clock)
    for (const reason of ['clear', 'resume'] as const) {
      is.detected.length = 0
      await endTurn($, clock)
      expect(is.detected).toEqual([])
      await $.session.end({ reason, sessionId: 'session-a', resume: { command: '' } } as never)
      await endTurn($, clock)
      expect(is.detected).toEqual(['/lib/kit'])
    }
  })

  test('sub-agents are read by their ids, and one it cannot read is said', async ($, on) => {
    const { world: is, clock } = world(on, {
      rows: [row(readOf('/work/app/a.ts'), use('Agent', {}, { agentId: 'one' }), use('Agent', {}, { agentId: 'gone' }))],
      agents: { one: [row(readOf('/work/app/b.ts'), readOf('/work/app/a.ts'), use('Agent', {}, { agentId: 'two' }))], two: [row(editOf('/work/app/c.ts'), use('Agent', {}, { agentId: 'one' }))], late: [row(readOf('/work/app/d.ts'))] },
      running: ['late'],
    })
    await openPane($, clock)
    const trail = kept(is)
    expect(trail.files.map(one => [one.path, one.isAgentOnly])).toEqual([
      ['/work/app/b.ts', true],
      ['/work/app/a.ts', false],
      ['/work/app/d.ts', true],
      ['/work/app/c.ts', true],
    ])
    expect([trail.agents, trail.agentsUnread]).toEqual([3, 1])
    const words = await wordsOf($, 'terminal')
    expect(words).toContain('with 3 sub-agents')
    expect(words).toContain('1 sub-agent could not be read')
    expect(words).toContain('c.ts (sub-agent)')

    // One is read again only once its own turn has ended.
    is.agents.two = [row(editOf('/work/app/e.ts'))]
    await endTurn($, clock)
    expect(kept(is).files.map(one => one.path)).not.toContain('/work/app/e.ts')
    await $.turn.complete({ ...TURN, agentId: 'two' })
    await endTurn($, clock)
    expect(kept(is).files.map(one => one.path)).toContain('/work/app/e.ts')
  })

  test('a refused list falls back to the newest messages, and says it is partial', async ($, on) => {
    const { clock } = world(on, { rows: { deny: 'not now' }, newest: [row(readOf('/work/app/a.ts'))] })
    await openPane($, clock)
    expect(await wordsOf($, 'terminal')).toContain('This list may be incomplete')
    expect(await footer($, 'terminal')).toContain('trail app 1 file (partial)')
  })

  test('a repository question that fails groups by folder, says so, and is asked again', async ($, on) => {
    const { world: is, clock } = world(on, { rows: [row(readOf('/lib/kit/index.ts'))], isDetectRefused: true })
    await openPane($, clock)
    const words = await wordsOf($, 'terminal')
    expect(words).toContain('The repository of 1 folder could not be read, so it is grouped by folder.')
    expect(words).toContain('outside the session folder')
    is.isDetectRefused = false
    await endTurn($, clock)
    expect(kept(is).files[0]?.areaName).toBe('kit')
    is.detected.length = 0
    await endTurn($, clock)
    expect(is.detected).toEqual([])
  })

  test('a precomputed, a skipped and a sub-agent compaction move nothing', async ($, on) => {
    const { world: is, clock } = world(on)
    let answer: unknown = { messages: [said] }
    on('session.compact', () => answer as never)
    await endTurn($, clock)
    await $.session.compact({ trigger: 'precompute', messages: ROWS } as never)
    await $.session.compact({ trigger: 'auto', agentId: 'helper', messages: ROWS } as never)
    answer = { skip: 'a hook said no' }
    await $.session.compact({ trigger: 'manual', messages: ROWS } as never)
    await clock.settle()
    const trail = kept(is)
    expect([trail.files.length, trail.earlier.length, trail.compactions]).toEqual([7, 0, 0])
  })

  test('a cleared conversation starts a new trail', async ($, on) => {
    const { world: is, clock } = world(on, { rows: [said] })
    on('session.compact', () => ({ messages: [said] }) as never)
    await $.session.compact({ trigger: 'manual', messages: ROWS } as never)
    await endTurn($, clock)
    expect(kept(is).earlier).toHaveLength(7)
    await $.session.end({ reason: 'clear', sessionId: 'session-a', resume: { command: '' } } as never)
    expect(kept(is).earlier).toHaveLength(0)
    expect(await footer($, 'terminal')).not.toContain('trail ')
  })

  test('another session under the same state drops the earlier trail', async ($, on) => {
    const { world: is, clock } = world(on, { rows: [said] })
    on('session.compact', () => ({ messages: [said] }) as never)
    await $.session.compact({ trigger: 'manual', messages: ROWS } as never)
    await clock.settle()
    is.session = 'session-b'
    await endTurn($, clock)
    const trail = kept(is)
    expect([trail.session, trail.earlier.length, trail.compactions]).toEqual(['session-b', 0, 0])
  })
})

test('a widget draws the glance alone', async ($, on) => {
  const { clock } = world(on)
  await openPane($, clock)
  expect(await wordsOf($, 'desktop', { placement: 'widget' })).toBe('trail app 2 files, docs 1, +3 areas')
})

test('a value an earlier version stored is declined', async ($, on) => {
  world(on)
  on('state.get', () => ({ value: { value: { files: 'old' }, version: 1 } }) as never)
  expect(await wordsOf($, 'desktop')).toContain('No file read or edited yet.')
})

const wide: TestBody = async ($, on) => {
  const { clock } = world(on, { rows: [...ROWS, row(readOf(`/work/app/${'deep/'.repeat(60)}end.ts`))] })
  await openPane($, clock)
  for (const [columns, direction] of [
    [80, 'column'],
    [120, 'column'],
    [160, 'row'],
  ] as const) {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: columns } })
    const boxes = await ui.findAll({ type: 'Box' })
    expect(boxes.some(one => one.props.flexDirection === 'row' && one.children.length === 2 && one.props.columnGap === 3)).toBe(direction === 'row')
    expect((await ui.find({ type: 'Text', text: /end\.ts/ }))?.text).toMatch(/….*end\.ts/)
    for (const one of await ui.findAll({ type: 'Text' })) if (one.props.wrap === 'truncate-end') expect(one.text.trimEnd().length).toBeLessThanOrEqual(columns)
    await ui.unmount()
  }
}
test('two columns only where there is room, and every row inside its width', wide)
