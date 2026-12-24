// The mod in a session: what it counts, draws and stores, on the terminal and on desktop.
import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type On = Parameters<TestBody>[1]
type Engine = Parameters<TestBody>[0]

const SURFACES = ['terminal', 'desktop'] as const
const SESSION = 'session-one'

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

/** The engine beneath the mod: it denies `rm`, asks about `git`, and allows the rest. */
function engine(on: On, entries: Record<string, unknown> = {}) {
  const at = { session: SESSION }
  const clock = mock.clock(on)
  const stored = new Map<string, unknown>(Object.entries(entries))
  const writes: string[] = []
  const opened: string[] = []
  on('store.get', (_, e) => ({ value: stored.get(e.key) }))
  on('store.set', (_, e) => {
    stored.set(e.key, e.value)
    writes.push(e.key)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    stored.delete(e.key)
    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...stored.keys()] }))
  on('session.id', () => ({ value: at.session }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('command.register', () => ({ value: { command: 'denials' } }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('tool.check', (_, e) => {
    const text = JSON.stringify(e.input)
    if (text.includes('rm ')) return { decision: 'deny', rule: 'Bash(rm:*)', reason: 'Removing files is off here.' }
    if (text.includes('git ')) return { decision: 'ask', reason: 'Commits are asked about.' }
    if (text.includes('quiet')) return { decision: 'deny' }
    return { decision: 'allow' }
  })
  return { at, clock, opened, stored, writes }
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
  test('holds the counts under the session\'s id, and no word of a call', async ($, on) => {
    const { clock, stored } = engine(on)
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

  test('keeps the newest 500 sessions', async ($, on) => {
    const zero = { denied: 0, asked: 0, unattended: 0, byTool: [], deniedBy: [] }
    const { clock, stored } = engine(on, Object.fromEntries(Array.from({ length: 501 }, (_, at) => [`old-${at}`, zero])))
    await start($)
    await check($, 'rm notes.txt')
    await endTurn($)
    await clock.settle()
    expect(stored.size).toBe(500)
    expect(stored.has('old-1')).toBe(false)
    expect(stored.has('old-2')).toBe(true)
    expect(stored.has(SESSION)).toBe(true)
  })
})

describe('the end of a session', () => {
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
