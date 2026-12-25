// The mod in a session: what it counts, draws and stores, on the terminal and on desktop.
import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { tidy } from '../hooks/tidy'

type On = Parameters<TestBody>[1]
type Engine = Parameters<TestBody>[0]

const SURFACES = ['terminal', 'desktop'] as const
const SESSION = 'session-one'
const DAY = 24 * 60 * 60 * 1000
const ZERO = { denied: 0, asked: 0, unattended: 0, byTool: [], deniedBy: [] }

const PANE = {
  plugin: 'denials',
  component: 'Pane',
  requestId: 'denials',
  props: {
    title: 'Denials',
    isFocused: false,
    bodyColumns: 100,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const STATUS = { plugin: 'denials', component: 'SessionMode', requestId: 'mode', props: { modes: ['focus'] } } as const

/** Calls on the shared store that a test holds back: each waits for the promise, and only then reads or writes. `got` runs once a read is made. */
type Held = { get?: (key: string, isVersioned: boolean) => Promise<void>; got?: () => void; set?: () => Promise<void> }

const never = () => new Promise<void>(() => undefined)

/** A call that waits until the test lets it go; the ones after it do not. */
function once(): { hold: () => Promise<void>; release: () => void } {
  let release: () => void = () => undefined
  const gate = new Promise<void>(done => { release = done })
  let isFirst = true
  const hold = () => {
    const wait = isFirst ? gate : Promise.resolve()
    isFirst = false
    return wait
  }
  return { hold, release: () => release() }
}

/** The engine beneath the mod: it denies `rm`, asks about `git`, and allows the rest. */
function engine(on: On, entries: Record<string, unknown> = {}, now = 0) {
  const at = { session: SESSION }
  const clock = mock.clock(on, { now })
  const stored = new Map<string, unknown>(Object.entries(entries))
  const versions = new Map<string, number>([...stored.keys()].map(key => [key, 1]))
  let last = 1
  const held: Held = {}
  const writes: string[] = []
  const opened: string[] = []
  const lines: { text: string; to: string }[] = []
  const version = (key: string) => (stored.has(key) ? (versions.get(key) ?? 1) : 0)
  /** A write, from this session or another. Every one gives the key a version it never had. */
  const put = (key: string, value: unknown, ifVersion?: number) => {
    if (ifVersion !== undefined && ifVersion !== version(key)) return { isSet: false, version: version(key) }
    last += 1
    stored.set(key, value)
    versions.set(key, last)
    return ifVersion === undefined ? undefined : { isSet: true, version: last }
  }
  const drop = (key: string, ifVersion?: number) => {
    if (ifVersion !== undefined && ifVersion !== version(key)) return { isDeleted: false, version: version(key) }
    stored.delete(key)
    return ifVersion === undefined ? undefined : { isDeleted: true, version: 0 }
  }
  on('store.get', async (_, e) => {
    await held.get?.(e.key, e.isVersioned === true)
    const answer = e.isVersioned ? { value: stored.get(e.key), version: version(e.key) } : { value: stored.get(e.key) }
    held.got?.()
    return answer
  })
  on('store.set', async (_, e) => {
    await held.set?.()
    const answer = put(e.key, e.value, e.ifVersion)
    if (answer?.isSet !== false) writes.push(e.key)
    return { value: answer }
  })
  on('store.delete', (_, e) => ({ value: drop(e.key, e.ifVersion) }))
  on('store.keys', () => ({ value: [...stored.keys()] }))
  on('session.id', () => ({ value: at.session }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('command.register', () => ({ value: { command: 'denials' } }))
  on('ui.log', (_, e) => {
    lines.push({ text: e.text, to: e.to })
    return { value: undefined }
  })
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('tool.check', (_, e) => {
    const text = JSON.stringify(e.input)
    if (text.includes('rm ')) return { decision: 'deny', rule: 'Bash(rm:*)', reason: 'Removing files is off here.' }
    if (text.includes('git ')) return { decision: 'ask', reason: 'Commits are asked about.' }
    if (text.includes('quiet') || e.tool === 'Silent') return { decision: 'deny' }
    return { decision: 'allow' }
  })
  /** Another session's cleanup of the same store at the time `when`, the real one. It has read `key` for the last time when `reread` runs. */
  const cleanup = (when: number, key: string, reread: () => Promise<void>) => {
    const store = {
      keys: async () => [...stored.keys()],
      get: async (one: string, options?: { isVersioned: true }) => {
        if (options === undefined) return stored.get(one)
        const answer = { value: stored.get(one), version: version(one) }
        if (one === key) await reread()
        return answer
      },
      set: async (one: string, value: unknown, options?: { ifVersion: number }) => put(one, value, options?.ifVersion),
      delete: async (one: string, options?: { ifVersion: number }) => drop(one, options?.ifVersion),
    }
    return tidy({ clock: { now: async () => when }, store } as unknown as Parameters<typeof tidy>[0], 'another', () => false)
  }
  return { at, cleanup, clock, held, lines, opened, put, stored, writes }
}

function start($: Engine) {
  return $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
}

let calls = 0
function check($: Engine, command: string, tool = 'Bash') {
  calls += 1
  return $.tool.check({ tool, input: { command }, tool_use_id: `call-${calls}`, approver: 'person' })
}

function endTurn($: Engine) {
  return $.turn.complete({ answer: 'Done.', durationMs: 5, isAborted: false, reason: 'answer', turnId: 'turn-1' })
}

function endSession($: Engine) {
  return $.session.end({ reason: 'other', sessionId: SESSION, resume: { id: SESSION } })
}

/** The labels the footer would show, as the engine's own component receives them. */
async function footer($: Engine, surface: (typeof SURFACES)[number], modes: string[][]) {
  modes.length = 0
  const ui = await $.ui.mount({ ...STATUS, surface })
  await ui.unmount()
  return modes[modes.length - 1]
}

function hearFooter(on: On): string[][] {
  const modes: string[][] = []
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    modes.push([...e.props.modes])
    return <Text>{e.props.modes.join(' & ')}</Text>
  })
  return modes
}

describe('the status row', () => {
  for (const surface of SURFACES) {
    test(`${surface}: nothing is added at zero, one segment at one or more, and other labels stay`, async ($, on) => {
      const { clock } = engine(on)
      const modes = hearFooter(on)
      await start($)
      await check($, 'ls')
      await clock.settle()
      expect(await footer($, surface, modes)).toEqual(['focus'])

      await check($, 'rm notes.txt')
      await clock.settle()
      expect(await footer($, surface, modes)).toEqual(['focus', '1 denied'])

      await check($, 'git commit')
      await clock.settle()
      expect(await footer($, surface, modes)).toEqual(['focus', '1 denied, 1 asked'])
    })
  }
})

describe('the pane', () => {
  for (const surface of SURFACES) {
    test(`${surface}: each call has its time, tool, first line, reason and who decided`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      await check($, 'rm notes.txt\nrm plan.txt')
      await check($, 'quiet')
      await check($, 'git commit')
      await clock.settle()

      const ui = await $.ui.mount({ ...PANE, surface })
      const shown = (await ui.findAll({ type: 'Text' })).map(one => one.text)
      expect(shown).toContain('2 denied, 1 asked in this session')
      expect(shown).toContain('✖ denied')
      expect(shown).toContain('? asked')
      expect(shown).toContain('Bash')
      expect(shown).toContain('rm notes.txt')
      expect(shown.join('\n')).not.toContain('plan.txt')
      expect(shown).toContain('reason: Removing files is off here.')
      expect(shown).toContain('by rule Bash(rm:*)')
      expect(shown).toContain('reason: not reported')
      expect(shown).toContain('by: not reported')
      expect(shown.filter(text => /^\d\d:\d\d:\d\d$/.test(text))).toHaveLength(3)
      expect(shown.indexOf('git commit')).toBeLessThan(shown.indexOf('rm notes.txt'))
      await ui.unmount()
    })

    test(`${surface}: says in one line that the answer to an ask is not reported`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      await check($, 'git commit')
      await clock.settle()
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.findAll({ type: 'Text', text: /answered to an ask is not reported/ })).toHaveLength(1)
      await ui.unmount()
    })

    test(`${surface}: holds nothing to press, type in or pick`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      await check($, 'rm notes.txt')
      await check($, 'git commit')
      await clock.settle()
      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.findAll({ type: 'Text' })).length).toBeGreaterThan(5)
      for (const type of ['Button', 'Input', 'Select', 'Link', 'Client']) expect(await ui.findAll({ type })).toHaveLength(0)
      await ui.unmount()
    })

    test(`${surface}: an empty session draws one line`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      await clock.settle()
      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.findAll({ type: 'Text' })).map(one => one.text)).toEqual(['No call was denied or asked about in this session.'])
      await ui.unmount()
    })

    test(`${surface}: a narrow pane gives who decided a line of its own`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      await check($, 'rm notes.txt')
      await clock.settle()
      for (const [bodyColumns, place] of [[50, 'line'], [100, 'row']] as const) {
        const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface })
        const boxes = await ui.findAll({ type: 'Box', text: /by rule/ })
        const inner = boxes[boxes.length - 1]
        expect(inner?.props.flexDirection).toBe(place === 'line' ? 'column' : 'row')
        await ui.unmount()
      }
    })
  }

  for (const surface of SURFACES) {
    test(`${surface}: minimized, it is the counts on one line`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      await check($, 'rm notes.txt')
      await check($, 'git commit')
      await clock.settle()
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'widget' }, surface })
      expect((await ui.findAll({ type: 'Text' })).map(one => one.text)).toEqual(['1 denied, 1 asked'])
      await ui.unmount()
    })

    test(`${surface}: says how many asks had nobody to answer them, and nothing when all had`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      const lines = async () => {
        await clock.settle()
        const ui = await $.ui.mount({ ...PANE, surface })
        const found = (await ui.findAll({ type: 'Text', text: /nobody who could answer/ })).map(one => one.text)
        await ui.unmount()
        return found
      }
      await check($, 'git status')
      expect(await lines()).toEqual([])
      await $.tool.check({ tool: 'Bash', input: { command: 'git commit' }, tool_use_id: 'alone-1' })
      expect(await lines()).toEqual(['For 1 ask the engine named nobody who could answer.'])
      await $.tool.check({ tool: 'Bash', input: { command: 'git tag' }, tool_use_id: 'alone-2' })
      expect(await lines()).toEqual(['For 2 asks the engine named nobody who could answer.'])
    })

    test(`${surface}: a subagent's call counts, and is marked as one`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      await check($, 'rm notes.txt')
      await $.tool.check({ tool: 'Bash', input: { command: 'rm plan.txt' }, tool_use_id: 'sub-1', agentId: 'helper', approver: 'person' })
      await clock.settle()
      const ui = await $.ui.mount({ ...PANE, surface })
      const shown = (await ui.findAll({ type: 'Text' })).map(one => one.text)
      expect(shown).toContain('2 denied in this session')
      expect(shown.filter(text => text.startsWith('by '))).toEqual(['by rule Bash(rm:*), in a subagent', 'by rule Bash(rm:*)'])
      await ui.unmount()
    })

    test(`${surface}: a call with no text says so`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      await $.tool.check({ tool: 'Silent', input: {}, tool_use_id: 'silent-1', approver: 'person' })
      await clock.settle()
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.findAll({ type: 'Text', text: 'the call carries no text' })).toHaveLength(1)
      await ui.unmount()
    })

    test(`${surface}: calls made at once are each counted and listed`, async ($, on) => {
      const { clock } = engine(on)
      await start($)
      await Promise.all([check($, 'rm a.txt'), check($, 'git commit'), check($, 'rm b.txt')])
      await clock.settle()
      const ui = await $.ui.mount({ ...PANE, surface })
      const shown = (await ui.findAll({ type: 'Text' })).map(one => one.text)
      expect(shown).toContain('2 denied, 1 asked in this session')
      for (const line of ['rm a.txt', 'git commit', 'rm b.txt']) expect(shown).toContain(line)
      await ui.unmount()
    })
  }

  test('opens on /denials, and no other time', async ($, on) => {
    const { clock, opened } = engine(on)
    await start($)
    await check($, 'rm notes.txt')
    await clock.settle()
    expect(opened).toEqual([])
    const answer = await $.command.run({ command: 'denials', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } })
    expect(opened).toEqual(['denials'])
    expect(answer).toMatchObject({ text: 'Denials pane opened.' })
  })
})

describe('auto mode', () => {
  test('a call the classifier refuses is one denial, and one it allows is nothing', async ($, on) => {
    const { clock } = engine(on)
    const modes = hearFooter(on)
    on('tool.judge', (_, e) => (JSON.stringify(e.input).includes('commit') ? { decision: 'deny', reason: 'Not part of the task.' } : { decision: 'allow' }))
    await start($)
    for (const [id, command] of [['one', 'git status'], ['two', 'git commit']] as const) {
      const call = { tool: 'Bash', input: { command }, tool_use_id: id, approver: 'person' } as const
      await $.tool.check(call)
      await $.tool.judge(call)
    }
    await clock.settle()
    expect(await footer($, 'terminal', modes)).toEqual(['focus', '1 denied'])
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: 'by classifier' })).toBeDefined()
    await ui.unmount()
  })

  test('an ask is not shown while the classifier is deciding it', async ($, on) => {
    const { clock } = engine(on)
    const modes = hearFooter(on)
    let answer: (verdict: { decision: 'ask' }) => void = () => undefined
    on('tool.judge', () => new Promise<{ decision: 'ask' }>(resolve => { answer = resolve }))
    await start($)
    const call = { tool: 'Bash', input: { command: 'git commit' }, tool_use_id: 'one', approver: 'person' } as const
    await $.tool.check(call)
    const judged = $.tool.judge(call)
    await clock.settle()
    expect(await footer($, 'terminal', modes)).toEqual(['focus'])
    answer({ decision: 'ask' })
    await judged
    await clock.settle()
    expect(await footer($, 'terminal', modes)).toEqual(['focus', '1 asked'])
  })
})

describe('the shared store', () => {
  test('holds the counts and their time under the session\'s id, and no word of a call', async ($, on) => {
    const { clock, stored } = engine(on, {}, 1_000)
    await start($)
    await check($, 'rm secret-plan.txt')
    await check($, 'git commit')
    await endTurn($)
    await clock.settle()
    expect([...stored.keys()]).toEqual([SESSION])
    expect(stored.get(SESSION)).toEqual({
      denied: 1,
      asked: 1,
      unattended: 0,
      byTool: [{ tool: 'Bash', denied: 1, asked: 1 }],
      deniedBy: [{ by: 'rule', count: 1 }],
      at: 1_000,
    })
    for (const word of ['secret', 'commit', 'rm', 'Removing', 'Commits']) expect(JSON.stringify([...stored])).not.toContain(word)
  })

  test('is not written at zero, nor twice for the same counts', async ($, on) => {
    const { clock, writes } = engine(on)
    await start($)
    await check($, 'ls')
    await endTurn($)
    await clock.settle()
    expect(writes).toEqual([])
    await check($, 'rm notes.txt')
    await endTurn($)
    await endTurn($)
    await clock.settle()
    expect(writes).toEqual([SESSION])
  })

  test('gives a restarted session its earlier counts back, and adds to them', async ($, on) => {
    const earlier = { denied: 4, asked: 2, unattended: 1, byTool: [{ tool: 'Bash', denied: 4, asked: 2 }], deniedBy: [{ by: 'classifier', count: 4 }] }
    const { clock, stored } = engine(on, { [SESSION]: earlier })
    const modes = hearFooter(on)
    await start($)
    await clock.settle()
    expect(await footer($, 'terminal', modes)).toEqual(['focus', '4 denied, 2 asked'])
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.settle()
    expect(stored.get(SESSION)).toMatchObject({ denied: 5, asked: 2 })
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: '6 earlier calls are counted above and no longer listed.' })).toBeDefined()
    await ui.unmount()
  })

  test('a tally it cannot read is left as it is, and the session still counts', async ($, on) => {
    const newer = { version: 9, total: 12 }
    const { clock, stored } = engine(on, { [SESSION]: newer })
    const modes = hearFooter(on)
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.settle()
    expect(stored.get(SESSION)).toEqual(newer)
    expect(await footer($, 'terminal', modes)).toEqual(['focus', '1 denied'])
  })

  test('past 500 sessions a tally gone old leaves, and one written lately stays wherever it is listed', async ($, on) => {
    const now = 100 * DAY
    const entries = Array.from({ length: 501 }, (_, at): [string, unknown] => [`other-${at}`, { ...ZERO, at: now - DAY }])
    // The store lists it first, and its session is still running.
    entries[0] = ['running', { ...ZERO, denied: 3, at: now - 20 * DAY }]
    entries[250] = ['old', { ...ZERO, at: now - 40 * DAY }]
    const { clock, stored } = engine(on, Object.fromEntries(entries), now)
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.settle()
    expect(stored.has('old')).toBe(false)
    expect(stored.get('running')).toMatchObject({ denied: 3 })
    expect(stored.has(SESSION)).toBe(true)
    expect(stored.size).toBe(501)
  })

  test('a cleanup held up past its five seconds removes nothing more, not the tally it was reading either', async ($, on) => {
    const now = 100 * DAY
    const entries = Array.from({ length: 501 }, (_, at): [string, unknown] => [`other-${at}`, { ...ZERO, at: now - DAY }])
    // With the session's own the store holds two too many, and these two are old enough to go.
    entries[0] = ['oldest', { ...ZERO, at: now - 50 * DAY }]
    entries[1] = ['old', { ...ZERO, at: now - 40 * DAY }]
    const { clock, held, stored } = engine(on, Object.fromEntries(entries), now)
    const slow = once()
    let tell: () => void = () => undefined
    const isReached = new Promise<void>(done => { tell = done })
    // Only the cleanup reads another session's tally with its version.
    held.get = (key, isVersioned) => {
      if (key !== 'oldest' || !isVersioned) return Promise.resolve()
      tell()
      return slow.hold()
    }
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await isReached
    await clock.advance(5_000)
    slow.release()
    await clock.settle()
    expect(['oldest', 'old'].filter(key => stored.has(key))).toEqual(['oldest', 'old'])
  })

  test('only a session\'s first counts start a cleanup, not the ones it writes after', async ($, on) => {
    const now = 100 * DAY
    const entries = Array.from({ length: 500 }, (_, at): [string, unknown] => [`other-${at}`, { ...ZERO, at: now - DAY }])
    const { clock, stored } = engine(on, Object.fromEntries(entries), now)
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.settle()
    stored.set('old', { ...ZERO, at: now - 40 * DAY })
    await check($, 'rm plan.txt')
    await endTurn($)
    await clock.settle()
    expect(stored.get(SESSION)).toMatchObject({ denied: 2 })
    expect(stored.has('old')).toBe(true)
  })

  test('an entry removed from outside comes back at the end of the next turn, with the same counts', async ($, on) => {
    const { clock, stored, writes } = engine(on)
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.settle()
    stored.delete(SESSION)
    await endTurn($)
    await clock.settle()
    expect(stored.get(SESSION)).toMatchObject({ denied: 1 })
    expect(writes).toEqual([SESSION, SESSION])
  })

  test('one that never answers a read does not hold back the counts, and what it holds is left alone', async ($, on) => {
    const earlier = { ...ZERO, denied: 4 }
    const { clock, held, stored } = engine(on, { [SESSION]: earlier })
    const modes = hearFooter(on)
    held.get = never
    await start($)
    await check($, 'rm notes.txt')
    await clock.advance(2_000)
    expect(await footer($, 'terminal', modes)).toEqual(['focus', '1 denied'])
    await check($, 'rm plan.txt')
    await clock.settle()
    expect(await footer($, 'terminal', modes)).toEqual(['focus', '2 denied'])
    held.get = undefined
    await endTurn($)
    await clock.settle()
    expect(stored.get(SESSION)).toEqual(earlier)
  })

  test('one that never answers a write holds back later counts for five seconds, no longer', async ($, on) => {
    const { clock, held } = engine(on)
    const modes = hearFooter(on)
    held.set = never
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await check($, 'rm plan.txt')
    await clock.advance(5_000)
    expect(await footer($, 'terminal', modes)).toEqual(['focus', '2 denied'])
  })

  test('a write that lands after its limit does not replace a newer one', async ($, on) => {
    const { clock, held, stored, writes } = engine(on)
    const slow = once()
    held.set = slow.hold
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.advance(5_000)
    await check($, 'rm plan.txt')
    await endTurn($)
    await clock.settle()
    expect(stored.get(SESSION)).toMatchObject({ denied: 2 })
    slow.release()
    await clock.settle()
    expect(stored.get(SESSION)).toMatchObject({ denied: 2 })
    expect(writes).toEqual([SESSION])
  })

  test('a read that comes back after its limit is followed by no write', async ($, on) => {
    const { clock, held, stored, writes } = engine(on)
    await start($)
    await check($, 'rm notes.txt')
    await clock.settle()
    const slow = once()
    held.get = slow.hold
    await endTurn($)
    await clock.advance(5_000)
    await check($, 'rm plan.txt')
    await endTurn($)
    await clock.settle()
    expect(stored.get(SESSION)).toMatchObject({ denied: 2 })
    slow.release()
    await clock.settle()
    expect(stored.get(SESSION)).toMatchObject({ denied: 2 })
    expect(writes).toEqual([SESSION])
  })

  test('a write of ours that lands late, before the newer one, is written over in the same turn', async ($, on) => {
    const { clock, held, stored } = engine(on)
    const slow = once()
    held.set = slow.hold
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.advance(5_000)
    await check($, 'rm plan.txt')
    // The second write has read its version; the first lands ahead of it.
    held.set = async () => {
      held.set = undefined
      slow.release()
      await clock.sleep(1)
    }
    await endTurn($)
    await clock.advance(1)
    expect(stored.get(SESSION)).toMatchObject({ denied: 2 })
  })
})

describe('an unchanged tally at a turn\'s end', () => {
  test('is written again once it is more than a day old, not at a day and not before', async ($, on) => {
    const now = 100 * DAY
    const { clock, stored, writes } = engine(on, {}, now)
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.settle()
    for (const ms of [DAY - 1, 1]) {
      await clock.advance(ms)
      await endTurn($)
      await clock.settle()
      expect(writes).toEqual([SESSION])
      expect(stored.get(SESSION)).toMatchObject({ denied: 1, at: now })
    }
    await clock.advance(1)
    await endTurn($)
    await clock.settle()
    expect(writes).toEqual([SESSION, SESSION])
    expect(stored.get(SESSION)).toMatchObject({ denied: 1, at: now + DAY + 1 })
  })

  test('is written again when the entry has no time', async ($, on) => {
    const now = 100 * DAY
    const { clock, put, stored } = engine(on, {}, now)
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.settle()
    put(SESSION, { ...ZERO, denied: 1 })
    await endTurn($)
    await clock.settle()
    expect(stored.get(SESSION)).toMatchObject({ denied: 1, at: now })
  })
})

describe('a save whose entry changes between its read and its write', () => {
  const saves = [["a turn's end", endTurn], ["the session's end", endSession]] as const
  for (const [name, save] of saves) {
    test(`${name}: is tried again until it lands, and says nothing`, async ($, on) => {
      const { clock, held, lines, put, stored } = engine(on)
      await start($)
      await check($, 'rm notes.txt')
      await clock.settle()
      let misses = 0
      held.set = async () => {
        if (misses === 4) return
        misses += 1
        put(SESSION, { ...ZERO, at: 0 })
      }
      await save($)
      await clock.settle()
      expect(misses).toBe(4)
      expect(stored.get(SESSION)).toMatchObject({ denied: 1 })
      expect(lines).toEqual([])
    })

    test(`${name}: gives up after five tries with one line, which names no session, path or number`, async ($, on) => {
      const { clock, held, lines, put, writes } = engine(on)
      await start($)
      await check($, 'rm notes.txt')
      await clock.settle()
      let tries = 0
      held.set = async () => {
        tries += 1
        put(SESSION, { ...ZERO, at: 0 })
      }
      // The clock stands still, so a session's end that waited for its limit would never come back.
      await save($)
      await clock.settle()
      expect(tries).toBe(5)
      expect(writes).toEqual([])
      expect(lines).toHaveLength(1)
      expect(lines[0]?.to).toBe('transcript')
      expect(lines[0]?.text).toContain('was not stored')
      expect(lines[0]?.text).not.toContain(SESSION)
      expect(lines[0]?.text).not.toMatch(/[\d/]/)
    })
  }
})

for (const answer of ['misses', 'is refused']) test(`a save whose fifth try ${answer} only after its limit says nothing, for newer saves have run since`, async ($, on) => {
  const { clock, held, lines, put } = engine(on)
  await start($)
  await check($, 'rm notes.txt')
  await clock.settle()
  const slow = once()
  let tell: () => void = () => undefined
  const isReached = new Promise<void>(done => { tell = done })
  let tries = 0
  held.set = async () => {
    tries += 1
    if (tries === 5) {
      tell()
      await slow.hold()
      if (answer === 'is refused') throw new Error('refused')
    }
    put(SESSION, { ...ZERO, at: 0 })
  }
  await endTurn($)
  await isReached
  await clock.advance(5_000)
  slow.release()
  await clock.settle()
  expect(tries).toBe(5)
  expect(lines).toEqual([])
})

describe('an unchanged tally that another process of the session has written over', () => {
  const now = 100 * DAY
  const saves = [["the session's end", endSession, 60_000], ["a turn's end more than a day later", endTurn, DAY + 1]] as const
  for (const [name, save, ms] of saves) {
    test(`${name}: the higher counts stand, with the present time`, async ($, on) => {
      const { clock, put, stored } = engine(on, {}, now)
      await start($)
      await check($, 'rm notes.txt')
      await endTurn($)
      await clock.settle()
      const higher = { denied: 7, asked: 2, unattended: 1, byTool: [{ tool: 'Bash', denied: 7, asked: 2 }], deniedBy: [{ by: 'rule', count: 7 }] }
      put(SESSION, { ...higher, at: now })
      await clock.advance(ms)
      await save($)
      await clock.settle()
      expect(stored.get(SESSION)).toEqual({ ...higher, at: now + ms })
    })

    test(`${name}: an entry this version cannot read stays as it is`, async ($, on) => {
      const { clock, lines, put, stored, writes } = engine(on, {}, now)
      await start($)
      await check($, 'rm notes.txt')
      await endTurn($)
      await clock.settle()
      const newer = { version: 9, total: 12 }
      put(SESSION, newer)
      await clock.advance(ms)
      await save($)
      await clock.settle()
      expect(stored.get(SESSION)).toEqual(newer)
      expect(writes).toEqual([SESSION])
      expect(lines).toEqual([])
    })
  }
})

describe('a session restarted under the same id', () => {
  const now = 100 * DAY
  // Not in the order the mod sorts tools in, as another version may have stored them.
  const earlier = {
    denied: 4,
    asked: 2,
    unattended: 0,
    byTool: [{ tool: 'Edit', denied: 1, asked: 0 }, { tool: 'Bash', denied: 3, asked: 2 }],
    deniedBy: [{ by: 'rule', count: 4 }],
  }

  test('that counts nothing new keeps what another process stored meanwhile, with the present time', async ($, on) => {
    const { clock, put, stored } = engine(on, { [SESSION]: { ...earlier, at: now - DAY } }, now)
    await start($)
    await clock.settle()
    const higher = { ...earlier, denied: 9, deniedBy: [{ by: 'rule', count: 9 }] }
    put(SESSION, { ...higher, at: now })
    await clock.advance(60_000)
    await endSession($)
    expect(stored.get(SESSION)).toEqual({ ...higher, at: now + 60_000 })
  })

  test('that counts nothing new stores its counts again when the entry is gone', async ($, on) => {
    const { clock, stored } = engine(on, { [SESSION]: { ...earlier, at: now - DAY } }, now)
    await start($)
    await clock.settle()
    stored.delete(SESSION)
    await endSession($)
    expect(stored.get(SESSION)).toMatchObject({ denied: 4, asked: 2, at: now })
  })

  test('that counts one more call stores it', async ($, on) => {
    const { clock, stored } = engine(on, { [SESSION]: { ...earlier, at: now - 1 } }, now)
    await start($)
    await check($, 'rm notes.txt')
    await clock.settle()
    await endSession($)
    expect(stored.get(SESSION)).toMatchObject({ denied: 5, asked: 2, at: now })
  })
})

describe('a store that refuses with an error', () => {
  const refuse = (): never => {
    throw new Error('refused')
  }

  for (const call of ['get', 'set'] as const) {
    test(`one refused ${call} is tried again, and nothing is said`, async ($, on) => {
      const { clock, held, lines, stored } = engine(on)
      await start($)
      await check($, 'rm notes.txt')
      await clock.settle()
      let refused = 0
      held[call] = async () => {
        if (refused > 0) return
        refused += 1
        refuse()
      }
      await endTurn($)
      await clock.settle()
      expect(refused).toBe(1)
      expect(stored.get(SESSION)).toMatchObject({ denied: 1 })
      expect(lines).toEqual([])
    })
  }

  test('one that refuses everything is told of once in three turns and once at the end, and the verdicts stand', async ($, on) => {
    const { clock, held, lines, writes } = engine(on)
    await start($)
    await check($, 'ls')
    await clock.settle()
    held.get = async () => refuse()
    held.set = async () => refuse()
    for (let turn = 0; turn < 3; turn += 1) {
      expect(await check($, 'rm notes.txt')).toEqual({ decision: 'deny', rule: 'Bash(rm:*)', reason: 'Removing files is off here.' })
      expect(await check($, 'git commit')).toEqual({ decision: 'ask', reason: 'Commits are asked about.' })
      expect(await check($, 'ls')).toEqual({ decision: 'allow' })
      expect(await endTurn($)).toEqual({ text: 'Done.' })
      await clock.settle()
      expect(lines).toHaveLength(1)
    }
    // The clock stands still, so an end that waited for its limit would never come back.
    expect(await endSession($)).toEqual({ sessionId: SESSION })
    expect(lines).toHaveLength(2)
    expect(writes).toEqual([])
  })
})

describe('the end of a session, with a cleanup at work', () => {
  const now = 100 * DAY
  const later = now + 31 * DAY

  /** A session whose tally is stored, and which then has no turn for 31 days. */
  async function idle($: Engine, on: On, entries: Record<string, unknown> = {}) {
    const world = engine(on, entries, now)
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await world.clock.settle()
    expect(world.stored.get(SESSION)).toMatchObject({ denied: 1, at: now })
    await world.clock.advance(31 * DAY)
    return world
  }

  test('an unchanged tally that is still there is written with the present time', async ($, on) => {
    const { stored } = await idle($, on)
    await endSession($)
    expect(stored.get(SESSION)).toMatchObject({ denied: 1, at: later })
  })

  test('an unchanged tally stored a minute ago is written with the present time too', async ($, on) => {
    const { clock, stored, writes } = engine(on, {}, now)
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.settle()
    await clock.advance(60_000)
    await endSession($)
    expect(stored.get(SESSION)).toMatchObject({ denied: 1, at: now + 60_000 })
    expect(writes).toEqual([SESSION, SESSION])
  })

  test('an entry removed long before the end stands again', async ($, on) => {
    const { stored } = await idle($, on)
    stored.delete(SESSION)
    await endSession($)
    expect(stored.get(SESSION)).toMatchObject({ denied: 1, at: later })
  })

  test('an entry removed just before the last save reads it stands again', async ($, on) => {
    const { held, stored } = await idle($, on)
    let removed = 0
    held.get = async () => {
      if (removed === 0) removed += Number(stored.delete(SESSION))
    }
    await endSession($)
    expect(removed).toBe(1)
    expect(stored.get(SESSION)).toMatchObject({ denied: 1, at: later })
  })

  test('an entry removed between the last save\'s read and its write stands again', async ($, on) => {
    const { held, stored } = await idle($, on)
    let removed = 0
    held.got = () => {
      if (removed === 0) removed += Number(stored.delete(SESSION))
    }
    await endSession($)
    expect(removed).toBe(1)
    expect(stored.get(SESSION)).toMatchObject({ denied: 1, at: later })
  })

  test('an entry a cleanup had picked, and removes after the last save, stands', async ($, on) => {
    const others = Array.from({ length: 500 }, (_, at): [string, unknown] => [`other-${at}`, { ...ZERO, at: later }])
    const { cleanup, stored } = await idle($, on, Object.fromEntries(others))
    let tell: () => void = () => undefined
    const isPicked = new Promise<void>(done => { tell = done })
    const slow = once()
    const cleaned = cleanup(later, SESSION, () => {
      tell()
      return slow.hold()
    })
    await isPicked
    await endSession($)
    slow.release()
    await cleaned
    expect(stored.get(SESSION)).toMatchObject({ denied: 1, at: later })
    expect(stored.size).toBe(501)
  })

  test('a session that counted nothing writes nothing', async ($, on) => {
    const { stored, writes } = engine(on)
    await start($)
    await check($, 'ls')
    await endSession($)
    expect(writes).toEqual([])
    expect(stored.size).toBe(0)
  })

  test('a session whose store could not be read writes nothing', async ($, on) => {
    const earlier = { ...ZERO, denied: 4 }
    const { clock, held, stored, writes } = engine(on, { [SESSION]: earlier })
    held.get = never
    await start($)
    await check($, 'rm notes.txt')
    await clock.advance(2_000)
    held.get = undefined
    await endSession($)
    expect(writes).toEqual([])
    expect(stored.get(SESSION)).toEqual(earlier)
  })
})

describe('the end of a session', () => {
  test('waits a second for a store that never answers, no longer', async ($, on) => {
    const { clock, held } = engine(on)
    await start($)
    await check($, 'rm notes.txt')
    await clock.settle()
    held.set = never
    let isOver = false
    const ended = $.session.end({ reason: 'other', sessionId: SESSION, resume: { id: SESSION } }).then(() => { isOver = true })
    await clock.advance(999)
    expect(isOver).toBe(false)
    await clock.advance(1)
    await ended
    expect(isOver).toBe(true)
  })

  test('stores what is not stored yet', async ($, on) => {
    const { stored } = engine(on)
    await start($)
    await check($, 'rm notes.txt')
    await $.session.end({ reason: 'other', sessionId: SESSION, resume: { id: SESSION } })
    expect(stored.get(SESSION)).toMatchObject({ denied: 1 })
  })

  test('a cleared conversation starts at zero under its new id', async ($, on) => {
    const { at, clock, stored } = engine(on)
    const modes = hearFooter(on)
    await start($)
    await check($, 'rm notes.txt')
    await clock.settle()
    at.session = 'session-two'
    await $.session.end({ reason: 'clear', sessionId: SESSION, resume: { id: SESSION } })
    expect(await footer($, 'terminal', modes)).toEqual(['focus'])
    await check($, 'rm a.txt')
    await check($, 'rm b.txt')
    await endTurn($)
    await clock.settle()
    expect(stored.get(SESSION)).toMatchObject({ denied: 1 })
    expect(stored.get('session-two')).toMatchObject({ denied: 2 })
  })
})
