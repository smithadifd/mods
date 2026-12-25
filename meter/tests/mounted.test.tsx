import type { RenderElement } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { MockClock, Plugin, TestBody } from 'claude-code/testing'

const HOUR = 3_600_000
const NOW = Date.parse('2030-01-15T12:00:00.000Z')
const SURFACES = ['terminal', 'desktop'] as const

const FOOTER = { plugin: 'meter', component: 'SessionMode', props: { modes: ['focus'] } } as const
const BARE_FOOTER = { ...FOOTER, props: { modes: [] } } as const
// The terminal's alone: no other surface has the line.
const STATUS_LINE = {
  plugin: 'meter',
  component: 'StatusLine',
  surface: 'terminal',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 80 },
} as const
const BAND = {
  plugin: 'meter',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 4,
    bodyColumns: 115,
    scroll: { offset: 0, bodyRows: 4 },
    view: {},
  },
} as const

const wide = (columns: number) => ({ viewport: { columns, rows: 40 } })

type Session = Parameters<TestBody>[0]
type On = Parameters<TestBody>[1]

type Figures = {
  context: { tokens?: number; window: number }
  rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[]
  cost?: { usd: number; hasUnknownPrice?: true }
}

const PLAN_WINDOWS = [
  { kind: 'five_hour', percentUsed: 42, resetsAt: new Date(NOW + 3 * HOUR).toISOString() },
  { kind: 'seven_day', percentUsed: 61, resetsAt: new Date(NOW + 52 * HOUR).toISOString() },
]

type Heard = { clock: MockClock; statuses: (string | undefined)[]; toasts: string[] }

/**
 * The engine beneath the mod: a clock, toasts, the model's answers and the usage `session.usage` gives.
 * `beforeEcho` is waited for before a measurement is echoed.
 */
function engine(on: On, usage?: () => Figures | Promise<Figures>, beforeEcho?: () => Promise<void>): Heard {
  const heard: Heard = { clock: mock.clock(on, { now: NOW }), statuses: [], toasts: [] }
  on('ui.status', (_$, e) => {
    heard.statuses.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', (_$, e) => {
    heard.toasts.push(e.text)
    return { value: undefined }
  })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.measure', async (_$, e) => {
    await beforeEcho?.()
    return { changed: e.changed }
  })
  on('session.usage', async () => {
    if (usage === undefined) throw new Error('no usage to read')
    return { value: { startedAt: NOW, ...(await usage()) } }
  })
  on('turn.step', async function* (_$, e) {
    yield { kind: 'text' as const, index: 0, text: 'Hello.' }
    return { turnId: e.turnId, index: e.index, answer: 'Hello.', toolUses: [], stopReason: 'end_turn' as const, usage: null }
  })
  return heard
}

/** A measurement as the engine raises it after a response. */
function measured(tokens: number | undefined, more: Partial<Figures> = {}) {
  const context = tokens === undefined ? { window: 1_000_000 } : { tokens, window: 1_000_000 }
  return { context, rateLimits: [], ...more, changed: ['context' as const] }
}

type Request = { turnId: string; model: string; effort?: 'low' | 'high'; index?: number; agentId?: string }

/** One model request, read to its end: what it streamed and what it came to. */
async function send($: Session, request: Request) {
  const stream = $.turn.step({ index: 0, messageCount: 1, ...request })
  const pieces: unknown[] = []
  for (;;) {
    const piece = await stream.next()
    if (piece.done === true) return { pieces, response: piece.value }
    pieces.push(piece.value)
  }
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

type Drawn = { type?: string; props?: Record<string, unknown>; children?: unknown[] }

/** The innermost element whose only child is `text`; `find` answers the outermost. */
function leaf(node: unknown, text: string): Drawn | undefined {
  if (typeof node !== 'object' || node === null) return undefined
  const drawn = node as Drawn
  if (drawn.children?.length === 1 && drawn.children[0] === text) return drawn
  for (const child of drawn.children ?? []) {
    const found = leaf(child, text)
    if (found !== undefined) return found
  }
  return undefined
}

/** Every string of a tree in order, with the engine's own drawing as `<engine>`. */
function words(node: unknown): string {
  if (typeof node === 'string') return node
  if (typeof node !== 'object' || node === null) return ''
  const drawn = node as Drawn
  if (drawn.type === 'engine') return '<engine>'
  return (drawn.children ?? []).map(words).join('')
}

/** What the footer reads with no modes in it, on each surface in turn. */
async function footers($: Session, columns = 200): Promise<string[]> {
  const read: string[] = []
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BARE_FOOTER, ...wide(columns), surface })
    read.push(words(await ui.drawn()).replace('<engine>', ''))
    await ui.unmount()
  }
  return read
}

const onBoth = (text: string) => [text, text]

describe('the footer', () => {
  test('leaves the engine its own drawing until there is a figure to show', async ($, on) => {
    engine(on)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...FOOTER, surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    }
    await $.session.measure(measured(undefined))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...FOOTER, surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    }
  })

  test('draws each part in its own color, after what the engine draws there', async ($, on) => {
    const heard = engine(on)
    await send($, { turnId: 'a', model: 'claude-sample-4-2', effort: 'high' })
    await $.session.measure(
      measured(312_000, {
        rateLimits: [
          { kind: 'five_hour', percentUsed: 93, resetsAt: new Date(NOW + HOUR).toISOString() },
          { kind: 'seven_day', percentUsed: 20, resetsAt: new Date(NOW + 120 * HOUR).toISOString() },
        ],
        cost: { usd: 2.5 },
      }),
    )
    const parts = [
      ['5h 93% fast resets 1h00m', { color: 'error', bold: false }],
      ['7d 20% resets 5d0h', { color: 'success', bold: false }],
      ['ctx 312k, past handoff line, limit 360k', { color: 'warning', bold: true }],
      ['sample 4.2 high', { bold: false }],
      ['$2.50 list-price est.', { color: 'subtle', bold: false }],
    ] as const
    const meter = parts.map(([text]) => text).join(' · ')
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...FOOTER, ...wide(200), surface })
      const tree = await ui.drawn()
      expect(words(tree)).toBe(`<engine> · ${meter}`)
      for (const [text, props] of parts) expect(leaf(tree, text)?.props).toMatchObject(props)
      // The model is in the surface's own text color, and what stands between the parts is dim.
      expect(leaf(tree, 'sample 4.2 high')?.props?.color).toBeUndefined()
      expect(leaf(tree, ' · ')?.props).toMatchObject({ dimColor: true })
      await ui.unmount()

      // With no modes the engine draws nothing there, so no separator leads.
      const bare = await $.ui.mount({ ...BARE_FOOTER, ...wide(200), surface })
      expect(words(await bare.drawn())).toBe(`<engine>${meter}`)
      await bare.unmount()
    }
    expect(heard.statuses).toEqual([])
  })

  test('fits its row at each width, and 60 columns of it at 80', async ($, on) => {
    engine(on)
    await send($, { turnId: 'a', model: 'claude-sample-4-2', effort: 'high' })
    await $.session.measure(measured(182_000, { rateLimits: PLAN_WINDOWS, cost: { usd: 2.5 } }))
    const at80 = '5h 42% · 7d 61% · ctx 182k/300k · sample 4.2 high'
    expect(at80.length <= 60).toBe(true)
    expect(await footers($, 80)).toEqual(onBoth(at80))
    expect(await footers($, 100)).toEqual(onBoth(`${at80} · $2.50 list est.`))
    expect(await footers($, 120)).toEqual(
      onBoth('5h 42% 3h00m · 7d 61% 2d4h · ctx 182k/300k · sample 4.2 high · $2.50 list est.'),
    )
    expect(await footers($, 160)).toEqual(
      onBoth('5h 42% resets 3h00m · 7d 61% resets 2d4h · ctx 182k, handoff at 300k · sample 4.2 high · $2.50 list-price est.'),
    )
  })

  test('is cut at the end of its row, never wrapped', async ($, on) => {
    engine(on)
    await $.session.measure(measured(120_000))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...FOOTER, ...wide(80), surface })
      const { children } = (await ui.drawn()) as Drawn
      expect(children?.length).toBe(2)
      expect((children?.[1] as Drawn).props).toMatchObject({ wrap: 'truncate-end' })
      await ui.unmount()
    }
  })

  test('takes a surface that has not measured itself for 80 columns', async ($, on) => {
    engine(on)
    await $.session.measure(measured(182_000, { rateLimits: PLAN_WINDOWS, cost: { usd: 2.5 } }))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BARE_FOOTER, surface })
      expect(words(await ui.drawn())).toBe('<engine>5h 42% 3h00m · 7d 61% 2d4h · ctx 182k/300k · $2.50 list est.')
      await ui.unmount()
    }
  })

  // 60 columns at 80, less the mode labels as they are drawn and the separator after them.
  for (const [modes, room] of [
    [['focus'], 52],
    [['focus', 'memory paused'], 36],
  ] as const) {
    test(`leaves room for the whole of its mode labels (${modes.join(' & ')})`, async ($, on) => {
      engine(on)
      await $.session.measure(measured(182_000))
      const rest = 'ctx 182k, handoff at 300k ·  high'.length
      const fits = 'm'.repeat(room - rest)
      const footer = async (model: string, turns: readonly string[]) => {
        // Twice, so that the second turn says nothing of a change.
        for (const turnId of turns) await send($, { turnId, model: `claude-${model}`, effort: 'high' })
        const read: string[] = []
        for (const surface of SURFACES) {
          const ui = await $.ui.mount({ ...FOOTER, props: { modes: [...modes] }, ...wide(80), surface })
          read.push(words(await ui.drawn()))
          await ui.unmount()
        }
        return read
      }
      expect(await footer(fits, ['a', 'b'])).toEqual(onBoth(`<engine> · ctx 182k, handoff at 300k · ${fits} high`))
      // One letter more is one column too many.
      expect(await footer(`${fits}m`, ['c', 'd'])).toEqual(onBoth(`<engine> · ctx 182k/300k · ${fits}m high`))
    })
  }

  test('keeps what another mod draws in the same place, and makes room for it', async ($, on) => {
    engine(on)
    on('ui.render', { component: 'SessionMode' }, ($, e) => {
      const { Text } = $.ui.resolve(e)
      return (<Text>3 open, 2 waiting on you</Text>) as RenderElement
    })
    await $.session.measure(measured(182_000, { rateLimits: PLAN_WINDOWS }))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BARE_FOOTER, ...wide(100), surface })
      // On its own the meter would say "resets" and "handoff at" here; the other mod's words cost it those.
      expect(words(await ui.drawn())).toBe('3 open, 2 waiting on you · 5h 42% 3h00m · 7d 61% 2d4h · ctx 182k/300k')
      await ui.unmount()
    }
  })

  test('is off when the option is off', { options: { footer: false } }, async ($, on) => {
    engine(on)
    await $.session.measure(measured(120_000))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...FOOTER, surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    }
  })

  test('follows the handoff line and the limit the options set', { options: { handoffTokens: 50_000, limitTokens: 80_000 } }, async ($, on) => {
    engine(on)
    await $.session.measure(measured(60_000))
    expect(await footers($)).toEqual(onBoth('ctx 60k, past handoff line, limit 80k'))
  })

  test('rounds a share with a fraction', async ($, on) => {
    engine(on)
    await $.session.measure(measured(undefined, { rateLimits: [{ kind: 'five_hour', percentUsed: 23.5 }] }))
    expect(await footers($)).toEqual(onBoth('5h 24%'))
  })
})

describe('the cost', () => {
  test('follows the plan windows as a list-price estimate', async ($, on) => {
    engine(on)
    await $.session.measure(measured(40_000, { rateLimits: [{ kind: 'five_hour', percentUsed: 10 }], cost: { usd: 2.5 } }))
    expect(await footers($)).toEqual(onBoth('5h 10% · ctx 40k, handoff at 300k · $2.50 list-price est.'))
  })

  test('leads where the session reports no plan windows', async ($, on) => {
    engine(on)
    await $.session.measure(measured(40_000, { cost: { usd: 2.5 } }))
    expect(await footers($)).toEqual(onBoth('$2.50 est. · ctx 40k, handoff at 300k'))
  })

  test('is marked when it holds a price nobody knows, with plan windows and without', async ($, on) => {
    engine(on)
    const cost = { usd: 2.5, hasUnknownPrice: true as const }
    await $.session.measure(measured(undefined, { cost }))
    expect(await footers($)).toEqual(onBoth('$2.50 est., a price unknown'))
    await $.session.measure(measured(undefined, { cost, rateLimits: [{ kind: 'five_hour', percentUsed: 10 }] }))
    expect(await footers($)).toEqual(onBoth('5h 10% · $2.50 list-price est., a price unknown'))
  })

  /** What a row of `columns` shows of a text that is cut at its end. */
  const cutAt = (text: string, columns: number) => (text.length > columns ? `${text.slice(0, columns - 1)}…` : text)
  const isBareAmount = (shown: string) => shown.replace(/\$2\.50 est/g, '').includes('$')
  // At 80 columns the meter has 60, less the line beneath and a separator: the cost's ten fit up to 47.
  const LENGTHS = [10, 47, 48, 57, 60, 66, 67, 68, 70, 72, 76, 80, 120]

  test('is never left without its label beside a long line, on both surfaces', async ($, on) => {
    engine(on)
    await $.session.measure(measured(undefined, { cost: { usd: 2.5 } }))
    for (const surface of SURFACES) {
      for (const length of LENGTHS) {
        const label = 'm'.repeat(length)
        const ui = await $.ui.mount({ ...FOOTER, props: { modes: [label] }, ...wide(80), surface })
        const drawn = words(await ui.drawn())
        await ui.unmount()
        expect(isBareAmount(cutAt(drawn.replace('<engine>', label), 80))).toBe(false)
        expect(drawn).toBe(length <= 47 ? '<engine> · $2.50 est.' : '<engine>')
      }
    }
  })

  test("is never left without its label beside a person's own status line", { options: { statusLine: true } }, async ($, on) => {
    engine(on)
    await $.session.measure(measured(undefined, { cost: { usd: 2.5 } }))
    const beside = async (text: string) => {
      const ui = await $.ui.mount({ ...STATUS_LINE, props: { ...STATUS_LINE.props, text } })
      const drawn = words(await ui.drawn())
      await ui.unmount()
      return drawn
    }
    for (const length of LENGTHS) {
      const own = 'm'.repeat(length)
      const drawn = await beside(own)
      expect(isBareAmount(cutAt(drawn.replace('<engine>', own), 80))).toBe(false)
      expect(drawn).toBe(length <= 47 ? '<engine> · $2.50 est.' : '<engine>')
    }
    // Forty characters of two columns each fill the row.
    expect(await beside('試'.repeat(40))).toBe('<engine>')
  })

  test('leaves room for mode labels in characters two columns wide', async ($, on) => {
    engine(on)
    await $.session.measure(measured(undefined, { cost: { usd: 2.5 } }))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...FOOTER, props: { modes: ['試'.repeat(40)] }, ...wide(80), surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    }
  })

  test('is not drawn before anything is spent', async ($, on) => {
    engine(on)
    await $.session.measure(measured(40_000, { cost: { usd: 0 } }))
    expect(await footers($)).toEqual(onBoth('ctx 40k, handoff at 300k'))
  })
})

describe('the model and the effort', () => {
  test('are those the turn was sent at, and no effort draws nothing for it', async ($, on) => {
    engine(on)
    await send($, { turnId: 'a', model: 'claude-plain-1' })
    expect(await footers($)).toEqual(onBoth('plain 1'))
  })

  test('show a change for exactly one turn', async ($, on) => {
    engine(on)
    await send($, { turnId: 'a', model: 'claude-sample-4-2', effort: 'high' })
    expect(await footers($)).toEqual(onBoth('sample 4.2 high'))

    // Another effort: marked over every request of the turn, and in words, not only in color.
    await send($, { turnId: 'b', model: 'claude-sample-4-2', effort: 'low' })
    expect(await footers($)).toEqual(onBoth('sample 4.2 low, was high'))
    await send($, { turnId: 'b', model: 'claude-sample-4-2', effort: 'low', index: 1 })
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BARE_FOOTER, ...wide(200), surface })
      expect(leaf(await ui.drawn(), 'sample 4.2 low, was high')?.props).toMatchObject({ color: 'suggestion', bold: true })
      await ui.unmount()
    }
    await send($, { turnId: 'c', model: 'claude-sample-4-2', effort: 'low' })
    expect(await footers($)).toEqual(onBoth('sample 4.2 low'))

    // Another model.
    await send($, { turnId: 'd', model: 'claude-other-3', effort: 'low' })
    expect(await footers($)).toEqual(onBoth('other 3 low, was sample 4.2 low'))
    await send($, { turnId: 'e', model: 'claude-other-3', effort: 'low' })
    expect(await footers($)).toEqual(onBoth('other 3 low'))
  })

  test("are the main conversation's, never a subagent's", async ($, on) => {
    engine(on)
    await send($, { turnId: 'a', model: 'claude-sample-4-2', effort: 'high' })
    await send($, { turnId: 'x', model: 'claude-other-3', effort: 'low', agentId: 'helper' })
    expect(await footers($)).toEqual(onBoth('sample 4.2 high'))
  })

  test('leave the response as it came, also when they cannot be noted', async ($, on) => {
    engine(on)
    let isBroken = false
    // Not a value this mod writes: comparing the next request with it throws.
    on('state.get', (_$, e, next) => (isBroken && e.key === 'sent' ? { value: { value: { turnId: 'a' }, version: 1 } } : next(e)))
    for (const index of [0, 1]) {
      const { pieces, response } = await send($, { turnId: 'a', model: 'claude-sample-4-2', effort: 'high', index })
      expect(pieces).toEqual([{ kind: 'text', index: 0, text: 'Hello.' }])
      expect(response).toMatchObject({ turnId: 'a', index, answer: 'Hello.', stopReason: 'end_turn' })
      isBroken = true
    }
  })
})

/** A mod above the meter that answers with how the meter's own hook ended. */
const WATCHER: Plugin = {
  name: 'watcher',
  tier: 'prepend',
  register(on) {
    on('turn.step', async function* (_$, e, next) {
      const response = yield* next(e)
      const meter = next.trace.find(one => one.plugin === 'meter')
      return { ...response, answer: `meter ${meter?.outcome}` }
    })
  },
}

test('a request whose model cannot be noted does not fail the hook', { plugins: [WATCHER] }, async ($, on) => {
  engine(on)
  let isBroken = false
  on('state.get', (_$, e, next) => (isBroken && e.key === 'sent' ? { value: { value: { turnId: 'a' }, version: 1 } } : next(e)))
  for (const index of [0, 1]) {
    const { response } = await send($, { turnId: 'a', model: 'claude-sample-4-2', effort: 'high', index })
    expect(response.answer).toBe('meter returned')
    isBroken = true
  }
})

describe('one place for the meter', () => {
  const METER = 'ctx 120k, handoff at 300k'

  /** Everything the mod draws under the prompt of a terminal, both places together. */
  async function underPrompt($: Session): Promise<{ footer: string; statusLine: string }> {
    const footer = await $.ui.mount({ ...BARE_FOOTER, surface: 'terminal' })
    const statusLine = await $.ui.mount(STATUS_LINE)
    const drawn = { footer: words(await footer.drawn()), statusLine: words(await statusLine.drawn()) }
    await footer.unmount()
    await statusLine.unmount()
    return drawn
  }

  test('is the footer, on the terminal and on the desktop', async ($, on) => {
    const { statuses } = engine(on)
    await $.session.measure(measured(120_000))
    expect(await underPrompt($)).toEqual({ footer: `<engine>${METER}`, statusLine: '<engine>' })
    expect(await footers($)).toEqual(onBoth(METER))
    expect(statuses).toEqual([])
  })

  test('is the status line when asked for, and the desktop keeps its footer', { options: { statusLine: true } }, async ($, on) => {
    const { statuses } = engine(on)
    await $.session.measure(measured(120_000))
    expect(await underPrompt($)).toEqual({ footer: '<engine>', statusLine: `<engine>${METER}` })
    expect(await footers($)).toEqual(['', METER])
    expect(statuses).toEqual([])
  })

  test("follows a person's own status line, in the columns that leaves", { options: { statusLine: true } }, async ($, on) => {
    engine(on)
    await $.session.measure(measured(182_000, { rateLimits: PLAN_WINDOWS }))
    const props = { ...STATUS_LINE.props, columns: 120, text: '\u001b[32mmain, 2 files changed\u001b[0m' }
    const ui = await $.ui.mount({ ...STATUS_LINE, props })
    const tree = await ui.drawn()
    expect(words(tree)).toBe('<engine> · 5h 42% resets 3h00m · 7d 61% resets 2d4h · ctx 182k/300k')
    expect(leaf(tree, 'ctx 182k/300k')?.props).toMatchObject({ color: 'success' })
    await ui.unmount()
  })
})

describe('the band', () => {
  for (const surface of SURFACES) {
    test(`shows past each line, hides on Hide and leaves when the context is back under (${surface})`, async ($, on) => {
      engine(on)
      const ui = await $.ui.mount({ ...BAND, surface })
      const band = async () => (await ui.find({ type: 'Text', text: /^Context is/ }))?.text
      expect(await band()).toBeUndefined()

      await $.session.measure(measured(299_000))
      expect(await band()).toBeUndefined()

      await $.session.measure(measured(312_000))
      expect(await band()).toContain('Context is 312k, past the 300k handoff line.')
      expect((await ui.find({ type: 'Text', text: /^Context is/ }))?.props.color).toBe('warning')
      expect((await ui.find({ key: 'hide' }))?.props.label).toBe('Hide')
      await ui.press({ key: 'hide' })
      expect(await band()).toBeUndefined()
      // Still hidden as the context grows within the same zone.
      await $.session.measure(measured(330_000))
      expect(await band()).toBeUndefined()

      // Hiding the handoff band does not hide the limit's.
      await $.session.measure(measured(365_000))
      expect(await band()).toContain('Context is 365k, past the 360k limit. Hand off now')
      expect((await ui.find({ type: 'Text', text: /^Context is/ }))?.props.color).toBe('error')

      await $.session.measure(measured(40_000))
      expect(await band()).toBeUndefined()
      await $.session.measure(measured(305_000))
      expect(await band()).toContain('Context is 305k')
      await ui.press({ key: 'hide' })
      expect(await band()).toBeUndefined()

      // A hidden band comes back at the next crossing.
      await $.session.measure(measured(40_000))
      await $.session.measure(measured(306_000))
      expect(await band()).toContain('Context is 306k')
      await ui.unmount()
    })

    test(`stays hidden when the context falls back to between the lines, until it rises past the limit (${surface})`, async ($, on) => {
      engine(on)
      const ui = await $.ui.mount({ ...BAND, surface })
      const band = async () => (await ui.find({ type: 'Text', text: /^Context is/ }))?.text
      await $.session.measure(measured(365_000))
      await ui.press({ key: 'hide' })
      await $.session.measure(measured(320_000))
      expect(await band()).toBeUndefined()
      // A compaction leaves the size unknown for a moment, which is not back under the line.
      await $.session.measure(measured(undefined))
      await $.session.measure(measured(310_000))
      expect(await band()).toBeUndefined()
      await $.session.measure(measured(366_000))
      expect(await band()).toContain('Context is 366k, past the 360k limit.')
      // One that is up when the context falls between the lines stays up and speaks of the line it is past.
      await $.session.measure(measured(320_000))
      expect(await band()).toContain('Context is 320k, past the 300k handoff line.')
      await ui.unmount()
    })
  }

  test('keeps what else is drawn above the prompt, under it', async ($, on) => {
    engine(on)
    on('ui.render', { component: 'AbovePrompt', plugin: 'meter' }, ($, e) => {
      const { Text } = $.ui.resolve(e)
      return (<Text>1 question waits</Text>) as RenderElement
    })
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      await $.session.measure(measured(40_000))
      expect(words(await ui.drawn())).toBe('1 question waits')
      await $.session.measure(measured(312_000))
      const tree = (await ui.drawn()) as Drawn
      expect(words(tree)).toBe(
        'Context is 312k, past the 300k handoff line. Ask for a handoff note and start fresh, or /compact. 1 question waits',
      )
      expect(tree.props).toMatchObject({ flexDirection: 'column' })
      await ui.unmount()
    }
  })

  test('gives way to a survey', async ($, on) => {
    engine(on)
    await $.session.measure(measured(312_000))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    }
  })

  test('is off when the option is off', { options: { band: false } }, async ($, on) => {
    engine(on)
    await $.session.measure(measured(365_000))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    }
  })

  test('never shows in a window too small to reach the handoff line', async ($, on) => {
    const heard = engine(on)
    await $.session.measure({ ...measured(0), context: { tokens: 199_000, window: 200_000 } })
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    }
    expect(heard.toasts).toEqual([])
  })
})

describe('the toast', () => {
  test('speaks once per line passed, and again after a return under it', async ($, on) => {
    const { toasts } = engine(on)
    await $.session.measure(measured(312_000))
    await $.session.measure(measured(320_000))
    expect(toasts).toEqual(['Context 312k: past the handoff line'])
    await $.session.measure(measured(361_000))
    await $.session.measure(measured(362_000))
    expect(toasts.slice(1)).toEqual(['Context 361k: past the limit'])
    await $.session.measure(measured(30_000))
    await $.session.measure(measured(301_000))
    expect(toasts.slice(2)).toEqual(['Context 301k: past the handoff line'])
    // The same line twice in a row, with a return under it between.
    await $.session.measure(measured(30_000))
    await $.session.measure(measured(302_000))
    expect(toasts.slice(3)).toEqual(['Context 302k: past the handoff line'])
  })

  test('says nothing on the way down, and speaks when the limit is passed again', async ($, on) => {
    const { toasts } = engine(on)
    await $.session.measure(measured(365_000))
    await $.session.measure(measured(320_000))
    await $.session.measure(measured(undefined))
    await $.session.measure(measured(310_000))
    expect(toasts).toEqual(['Context 365k: past the limit'])
    await $.session.measure(measured(361_000))
    expect(toasts.slice(1)).toEqual(['Context 361k: past the limit'])
  })

  test('speaks once when two readings cross a line together', async ($, on) => {
    const { toasts } = engine(on)
    await Promise.all([$.session.measure(measured(312_000)), $.session.measure(measured(313_000))])
    expect(toasts).toEqual(['Context 312k: past the handoff line'])
    expect(await footers($)).toEqual(onBoth('ctx 313k, past handoff line, limit 360k'))
  })
})

describe('the timer', () => {
  test('reads the meter when the session starts and again every minute', async ($, on) => {
    let tokens = 100_000
    const { clock } = engine(on, () => ({ context: { tokens, window: 1_000_000 }, rateLimits: [] }))
    await $.session.start(START)
    const ui = await $.ui.mount({ ...BARE_FOOTER, surface: 'terminal' })
    expect(words(await ui.drawn())).toBe('<engine>ctx 100k, handoff at 300k')
    tokens = 140_000
    await clock.advance(60_000)
    expect(words(await ui.drawn())).toBe('<engine>ctx 140k, handoff at 300k')
    await ui.unmount()
  })

  test("does not put an older reading over a turn's newer one", async ($, on) => {
    const old: Figures = { context: { tokens: 100_000, window: 1_000_000 }, rateLimits: [] }
    let isSlow = false
    let answer = () => {}
    let asked = () => {}
    const wasAsked = new Promise<void>(resolve => {
      asked = resolve
    })
    const { clock, toasts } = engine(on, () => {
      if (!isSlow) return old
      asked()
      return new Promise<Figures>(resolve => {
        answer = () => resolve(old)
      })
    })
    await $.session.start(START)
    isSlow = true
    const ticking = clock.advance(60_000)
    await wasAsked
    await $.session.measure(measured(312_000))
    answer()
    await ticking
    expect(await footers($)).toEqual(onBoth('ctx 312k, past handoff line, limit 360k'))
    await $.session.measure(measured(313_000))
    expect(toasts).toEqual(['Context 312k: past the handoff line'])

    // The next reading of the timer counts again.
    isSlow = false
    await clock.advance(60_000)
    expect(await footers($)).toEqual(onBoth('ctx 100k, handoff at 300k'))
  })

  test("keeps its own newer reading when a turn's older one lands late", async ($, on) => {
    let isHeld = false
    let release = () => {}
    let arrived = () => {}
    const hasArrived = new Promise<void>(resolve => {
      arrived = resolve
    })
    const { clock, toasts } = engine(
      on,
      () => ({ context: { tokens: 100_000, window: 1_000_000 }, rateLimits: [] }),
      () => {
        if (!isHeld) return Promise.resolve()
        arrived()
        return new Promise(resolve => {
          release = resolve
        })
      },
    )
    await $.session.start(START)
    isHeld = true
    const late = $.session.measure(measured(312_000))
    await hasArrived
    await clock.advance(60_000)
    expect(await footers($)).toEqual(onBoth('ctx 100k, handoff at 300k'))
    release()
    await late
    expect(await footers($)).toEqual(onBoth('ctx 100k, handoff at 300k'))
    expect(toasts).toEqual([])

    // The next turn's reading counts again.
    isHeld = false
    await $.session.measure(measured(120_000))
    expect(await footers($)).toEqual(onBoth('ctx 120k, handoff at 300k'))
  })

  test('recovers when the usage could not be read at first, having drawn nothing', async ($, on) => {
    let canRead = false
    const { clock, toasts } = engine(on, () => {
      if (!canRead) throw new Error('no usage to read')
      return { context: { tokens: 100_000, window: 1_000_000 }, rateLimits: [] }
    })
    await $.session.start(START)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...FOOTER, surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    }
    expect(toasts).toEqual([])
    canRead = true
    await clock.advance(60_000)
    expect(await footers($)).toEqual(onBoth('ctx 100k, handoff at 300k'))
    // A reading that fails later leaves what is on screen.
    canRead = false
    await clock.advance(60_000)
    expect(await footers($)).toEqual(onBoth('ctx 100k, handoff at 300k'))
  })
})

/** A mod above the meter that says in a toast how the meter's own hook ended, at the start and on a measurement. */
const MEASURE_WATCHER: Plugin = {
  name: 'measure-watcher',
  tier: 'prepend',
  register(on) {
    on('session.start', async ($, e, next) => {
      const started = await next(e)
      $.ui.toast(`start ${next.trace.find(one => one.plugin === 'meter')?.outcome}`)
      return started
    })
    on('session.measure', async ($, e, next) => {
      const echoed = await next(e)
      $.ui.toast(`meter ${next.trace.find(one => one.plugin === 'meter')?.outcome}`)
      return echoed
    })
  },
}

test('usage that cannot be read at the start does not fail the hook', { plugins: [MEASURE_WATCHER] }, async ($, on) => {
  const { toasts } = engine(on)
  await $.session.start(START)
  expect(toasts).toEqual(['start returned'])
})

describe('a reading that cannot be written', () => {
  /** Refuses one write of the reading each time `isDue` is set. A hook that threw instead would be skipped, and the write would land. */
  function refusing(on: On): { isDue: boolean; count: number } {
    const refusal = { isDue: false, count: 0 }
    on('state.set', { plugin: 'meter', key: 'reading' }, (_$, e, next) => {
      if (!refusal.isDue) return next(e)
      refusal.isDue = false
      refusal.count += 1
      return { deny: 'not this one' }
    })
    return refusal
  }

  test('leaves what is on screen, and the next one is drawn', async ($, on) => {
    const { toasts } = engine(on)
    const refusal = refusing(on)
    await $.session.measure(measured(100_000))
    refusal.isDue = true
    await $.session.measure(measured(312_000))
    expect(refusal.count).toBe(1)
    expect(await footers($)).toEqual(onBoth('ctx 100k, handoff at 300k'))
    expect(toasts).toEqual([])

    await $.session.measure(measured(313_000))
    expect(await footers($)).toEqual(onBoth('ctx 313k, past handoff line, limit 360k'))
    expect(toasts).toEqual(['Context 313k: past the handoff line'])
  })

  test('fails the hook that brought it, and only that one', { plugins: [MEASURE_WATCHER] }, async ($, on) => {
    const { toasts } = engine(on)
    const refusal = refusing(on)
    await $.session.measure(measured(100_000))
    refusal.isDue = true
    await $.session.measure(measured(110_000))
    await $.session.measure(measured(120_000))
    expect(toasts).toEqual(['meter returned', 'meter kept', 'meter returned'])
  })

  test('at the start of the session leaves the timer running', { plugins: [MEASURE_WATCHER] }, async ($, on) => {
    let reads = 0
    const { clock, toasts } = engine(on, () => {
      reads += 1
      return { context: { tokens: 100_000, window: 1_000_000 }, rateLimits: [] }
    })
    const refusal = refusing(on)
    refusal.isDue = true
    await $.session.start(START)
    expect(refusal.count).toBe(1)
    expect(toasts).toEqual(['start kept'])
    expect(await footers($)).toEqual(onBoth(''))

    // The timer's first reading comes a full minute after the start, not before.
    await clock.advance(59_999)
    expect(reads).toBe(1)
    await clock.advance(1)
    expect(await footers($)).toEqual(onBoth('ctx 100k, handoff at 300k'))
    expect(reads).toBe(2)
  })
})
