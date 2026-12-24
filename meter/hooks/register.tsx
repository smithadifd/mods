import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionUsage } from 'claude-code'

import { drawBand, drawFooter } from './draw'
import { isEmpty, linesFrom, passedLine, toReading } from './meter'
import type { Lines } from './meter'
import { bandText, footerSegments, statusText, toastText } from './text'

const reading = atom({ plugin: 'meter', key: 'reading' } as const, null)
const hiddenZone = atom({ plugin: 'meter', key: 'hiddenZone' } as const, null)
const toastedZone = atom({ plugin: 'meter', key: 'toastedZone' } as const, null)

// The resets count down, so re-read this often between turns.
const TICK_MS = 60_000

type Usage = Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'>

async function show($: EngineInterface, usage: Usage, lines: Lines, isStatusOn: boolean): Promise<void> {
  const fresh = toReading(usage)
  await update($, reading, () => fresh)
  // Claude Code draws a status line in its own color, so it is off by default:
  // the footer carries the same text, each part in its own color.
  if (isStatusOn) $.ui.status(isEmpty(fresh) ? undefined : statusText(fresh, lines, await $.clock.now()))

  const line = passedLine(fresh, lines)
  if (line !== null) {
    if ((await read($, toastedZone)) === line) return
    await update($, toastedZone, () => line)
    $.ui.toast(toastText(fresh.tokens ?? 0, line), { timeoutMs: 8000 })
    return
  }
  // Back under the line (after /compact or /clear): the next crossing toasts and bands again.
  if ((await read($, toastedZone)) !== null) await update($, toastedZone, () => null)
  if ((await read($, hiddenZone)) !== null) await update($, hiddenZone, () => null)
}

async function measure($: EngineInterface, lines: Lines, isStatusOn: boolean): Promise<void> {
  let usage: Usage
  try {
    usage = await $.session.usage()
  } catch {
    // No figures this time: what is on screen stands until the next reading.
    return
  }
  await show($, usage, lines, isStatusOn)
}

export const register: Register = (on, options) => {
  const lines = linesFrom(options)
  const isBandOn = options.band !== false
  const isFooterOn = options.footer !== false
  const isStatusOn = options.statusLine === true

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await measure($, lines, isStatusOn)
    $.clock.every(TICK_MS, () => measure($, lines, isStatusOn))
    return started
  })

  on('session.measure', async ($, e, next) => {
    const echoed = await next(e)
    await show($, e, lines, isStatusOn)
    return echoed
  })

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const beneath = await next(e)
    if (!isFooterOn) return beneath
    const current = await read($, reading)
    if (current === null || isEmpty(current)) return beneath
    // Claude Code's own drawing of no modes is nothing at all.
    const isBare = beneath.type === 'engine' && e.props.modes.length === 0
    return drawFooter($.ui.resolve(e), beneath, isBare, footerSegments(current, lines, await $.clock.now()))
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!isBandOn || e.props.hasSurvey) return next(e)
    const current = await read($, reading)
    if (current === null) return next(e)
    const line = passedLine(current, lines)
    const text = bandText(current, lines)
    if (line === null || text === null || (await read($, hiddenZone)) === line) return next(e)
    return drawBand($.ui.resolve(e), line, text, () => void update($, hiddenZone, () => line))
  })
}
