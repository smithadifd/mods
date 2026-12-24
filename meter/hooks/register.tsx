import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, SessionUsage, TurnStepInput } from 'claude-code'

import { drawBand, drawMeter, drawnWidth, printedWidth } from './draw'
import type { Ui } from './draw'
import { linesFrom, nextSent, passedLine, rankOf, toReading } from './meter'
import type { Lines } from './meter'
import { bandText, columnsOf, meterSegments, roomIn, toastText } from './text'

const reading = atom({ plugin: 'meter', key: 'reading' } as const, null)
const sent = atom({ plugin: 'meter', key: 'sent' } as const, null)
const lastLine = atom({ plugin: 'meter', key: 'lastLine' } as const, null)
const hiddenLine = atom({ plugin: 'meter', key: 'hiddenLine' } as const, null)

// The resets count down, so re-read this often between turns.
const TICK_MS = 60_000

type Usage = Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'>

/** The readings of one load: how many were begun, the newest that landed, and the landing under way. */
type Readings = { begun: number; landed: number; queue: Promise<void> }

async function show($: EngineInterface, usage: Usage, lines: Lines): Promise<void> {
  const fresh = toReading(usage)
  await update($, reading, () => fresh)
  // Just compacted or cleared: the size is not known until the next response, so
  // the context is not known to be back under a line either.
  if (fresh.tokens === null) return

  const line = passedLine(fresh, lines)
  const before = await read($, lastLine)
  if (line === before) return
  await update($, lastLine, () => line)
  const isUpward = rankOf(line) > rankOf(before)
  if (isUpward || line === null) await update($, hiddenLine, () => null)
  if (isUpward && line !== null) $.ui.toast(toastText(fresh.tokens, line), { timeoutMs: 8000 })
}

/**
 * Lands readings one at a time and in the order they were begun, whichever comes
 * back first: an older one is dropped, and one crossing is seen by one of them.
 */
async function land($: EngineInterface, readings: Readings, ticket: number, usage: Usage, lines: Lines): Promise<void> {
  const landing = readings.queue.then(async () => {
    if (ticket < readings.landed) return
    readings.landed = ticket
    await show($, usage, lines)
  })
  readings.queue = landing.catch(() => undefined)
  await landing
}

async function measure($: EngineInterface, readings: Readings, lines: Lines): Promise<void> {
  const ticket = ++readings.begun
  let usage: Usage
  try {
    usage = await $.session.usage()
  } catch {
    // No figures this time: what is on screen stands until the next reading.
    return
  }
  await land($, readings, ticket, usage, lines)
}

async function noteSent($: EngineInterface, step: Pick<TurnStepInput, 'turnId' | 'model' | 'effort'>): Promise<void> {
  const before = await read($, sent)
  if (nextSent(before, step) !== before) await update($, sent, latest => nextSent(latest, step))
}

/** The meter after `beneath`, as wide as the row lets it be; `beneath` alone while there is nothing to show. */
async function withMeter(
  $: EngineInterface,
  ui: Ui,
  beneath: RenderElement,
  lines: Lines,
  columns: number | undefined,
  engineWidth: number,
): Promise<RenderElement> {
  const taken = drawnWidth(beneath, engineWidth)
  const figures = { reading: await read($, reading), sent: await read($, sent) }
  const segments = meterSegments(figures, lines, await $.clock.now(), roomIn(columns, taken))
  return segments.length === 0 ? beneath : drawMeter(ui, beneath, taken === 0, segments)
}

export const register: Register = (on, options) => {
  const lines = linesFrom(options)
  const isBandOn = options.band !== false
  const isFooterOn = options.footer !== false
  const isStatusOn = options.statusLine === true
  const readings: Readings = { begun: 0, landed: 0, queue: Promise.resolve() }

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // Before the first reading, so that one that fails does not cost the session its timer.
    $.clock.every(TICK_MS, () => measure($, readings, lines))
    await measure($, readings, lines)
    return started
  })

  on('session.measure', async ($, e, next) => {
    const ticket = ++readings.begun
    const echoed = await next(e)
    await land($, readings, ticket, e, lines)
    return echoed
  })

  on('turn.step', async function* ($, e, next) {
    // A subagent's requests are its own: the readout is the main conversation's.
    // Noted beside the request, never ahead of it, and a failure to note is let go.
    const noted = e.agentId === undefined ? noteSent($, e).catch(() => undefined) : undefined
    const response = yield* next(e)
    await noted
    return response
  })

  // One place per surface: the terminal's status line when asked for, the footer everywhere else.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const beneath = await next(e)
    if (!isFooterOn || (isStatusOn && e.surface === 'terminal')) return beneath
    // Claude Code draws the modes joined, and nothing at all where there are none.
    return withMeter($, $.ui.resolve(e), beneath, lines, e.viewport?.columns, columnsOf(e.props.modes.join(' & ')))
  })

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const beneath = await next(e)
    if (!isStatusOn) return beneath
    return withMeter($, $.ui.resolve(e), beneath, lines, e.props.columns, printedWidth(e.props.text ?? ''))
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const beneath = await next(e)
    if (!isBandOn || e.props.hasSurvey) return beneath
    const current = await read($, reading)
    if (current === null) return beneath
    const line = passedLine(current, lines)
    const text = bandText(current, lines)
    if (line === null || text === null) return beneath
    // Hidden at the limit stays hidden when the context falls back to between the lines.
    if (rankOf(await read($, hiddenLine)) >= rankOf(line)) return beneath
    return drawBand($.ui.resolve(e), beneath, line, text, () => void update($, hiddenLine, () => line))
  })
}
