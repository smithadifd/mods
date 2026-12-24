import type { RenderElement } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import type { MockClock, TestBody } from 'claude-code/testing'

const HOUR = 3_600_000
const NOW = Date.parse('2030-01-15T12:00:00.000Z')
const SURFACES = ['terminal', 'desktop'] as const

const FOOTER = { plugin: 'meter', component: 'SessionMode', props: { modes: ['focus'] } } as const
const BARE_FOOTER = { ...FOOTER, props: { modes: [] } } as const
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

type On = Parameters<TestBody>[1]

type Figures = {
  context: { tokens?: number; window: number }
  rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[]
  cost?: { usd: number }
}

type Heard = { clock: MockClock; statuses: (string | undefined)[]; toasts: string[] }

/** The engine beneath the mod: a clock, a status line, toasts and the usage `session.usage` answers. */
function engine(on: On, usage?: () => Figures): Heard {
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
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('session.usage', () => {
    if (usage === undefined) throw new Error('no usage to read')
    return { value: { startedAt: NOW, ...usage() } }
  })
  return heard
}

/** A measurement as the engine raises it after a response. */
function measured(tokens: number | undefined, more: Partial<Figures> = {}) {
  const context = tokens === undefined ? { window: 1_000_000 } : { tokens, window: 1_000_000 }
  return { context, rateLimits: [], ...more, changed: ['context' as const] }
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
    await $.session.measure(
      measured(312_000, {
        rateLimits: [
          { kind: 'five_hour', percentUsed: 93, resetsAt: new Date(NOW + HOUR).toISOString() },
          { kind: 'seven_day', percentUsed: 20, resetsAt: new Date(NOW + 120 * HOUR).toISOString() },
        ],
        cost: { usd: 2.5 },
      }),
    )
    const meter = 'ctx 312k, past handoff line, limit 360k · 5h 93% fast resets 1h00m · 7d 20% resets 5d0h'
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...FOOTER, surface })
      const tree = await ui.drawn()
      expect(words(tree)).toBe(`<engine> · ${meter}`)
      expect(leaf(tree, 'ctx 312k, past handoff line, limit 360k')?.props).toMatchObject({ color: 'warning', bold: true })
      expect(leaf(tree, '5h 93% fast resets 1h00m')?.props).toMatchObject({ color: 'error', bold: false })
      expect(leaf(tree, '7d 20% resets 5d0h')?.props).toMatchObject({ color: 'success', bold: false })
      await ui.unmount()

      // With no modes the engine draws nothing there, so no separator leads.
      const bare = await $.ui.mount({ ...BARE_FOOTER, surface })
      expect(words(await bare.drawn())).toBe(`<engine>${meter}`)
      await bare.unmount()
    }
    expect(heard.statuses).toEqual([])
  })

  test('keeps what another mod draws in the same place', async ($, on) => {
    engine(on)
    on('ui.render', { component: 'SessionMode' }, ($, e) => {
      const { Text } = $.ui.resolve(e)
      return (<Text>3 open</Text>) as RenderElement
    })
    await $.session.measure(measured(120_000))
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BARE_FOOTER, surface })
      expect(words(await ui.drawn())).toBe('3 open · ctx 120k, handoff at 300k')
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
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BARE_FOOTER, surface })
      expect(words(await ui.drawn())).toBe('<engine>ctx 60k, past handoff line, limit 80k')
      await ui.unmount()
    }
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
  }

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

test('a toast speaks once per line passed, and again after a return under it', async ($, on) => {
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

test('the status line is drawn when asked for, and cleared when there is nothing to show', { options: { statusLine: true } }, async ($, on) => {
  const { statuses } = engine(on)
  await $.session.measure(measured(undefined))
  expect(statuses).toEqual([undefined])
  await $.session.measure(measured(120_000, { cost: { usd: 2.5 } }))
  expect(statuses.at(-1)).toBe('ctx 120k, handoff at 300k · $2.50 est.')
  await $.session.measure(measured(undefined))
  expect(statuses.at(-1)).toBeUndefined()
})

test('the meter is read when the session starts and again every minute', async ($, on) => {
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

test('a session whose usage cannot be read starts, draws nothing and recovers', async ($, on) => {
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
  const ui = await $.ui.mount({ ...BARE_FOOTER, surface: 'desktop' })
  expect(words(await ui.drawn())).toBe('<engine>ctx 100k, handoff at 300k')
  await ui.unmount()
})
