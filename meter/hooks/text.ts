// The words: a reading as the short texts a person reads, and how they shrink to fit.
import type { Line, PlanWindow, Reading, Sent, Setting } from '../types'
import { contextTone, isChanged, isSmallWindow, paceOf, passedLine, planTone, shownPercent, zoneOf } from './meter'
import type { Lines, Tone } from './meter'

const LABEL: Record<string, string> = {
  five_hour: '5h',
  seven_day: '7d',
  spend_limit: 'spend',
}

/** `tone` null is the surface's own text color. */
export type Segment = { text: string; tone: Tone | null; isBold: boolean }

/** What there is to draw; either is null until the engine has told it. */
export type Figures = { reading: Reading | null; sent: Sent | null }

export const SEPARATOR = ' · '

// Assumed where a surface has not measured itself.
const DEFAULT_COLUMNS = 80
const MAX_MODEL_NAME = 20

// Characters that take two columns: East Asian scripts, full-width forms and emoji.
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/gu

/** How many columns a text takes; where that is not certain, rather too many than too few. */
export function columnsOf(text: string): number {
  const wide = text.match(WIDE) ?? []
  return wide.reduce((sum, one) => sum + 2 - one.length, text.length)
}

/** 182000 -> "182k", 1000000 -> "1M", 950 -> "950". */
export function compact(n: number): string {
  // From 999,500 up, "1000k" would show: switch to millions with one decimal.
  if (n >= 999_500) return `${Math.round(n / 100_000) / 10}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return String(Math.round(n))
}

/** A duration as "45m", "3h05m" or "2d4h". */
export function span(ms: number): string {
  if (ms <= 0) return 'now'
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h${String(minutes % 60).padStart(2, '0')}m`
  return `${Math.floor(hours / 24)}d${hours % 24}h`
}

/** `mid` drops the word "resets", `short` the time to the reset, `bare` the pace as well. */
export type PlanForm = 'full' | 'mid' | 'short' | 'bare'

export function planText(planWindow: PlanWindow, now: number, form: PlanForm = 'full'): string {
  const used = `${LABEL[planWindow.kind] ?? planWindow.kind} ${shownPercent(planWindow)}%`
  if (form === 'bare') return used
  const pace = paceOf(planWindow, now)
  const resets = planWindow.resetsAt === null ? Number.NaN : Date.parse(planWindow.resetsAt)
  const parts = [used]
  if (pace !== null) parts.push(pace)
  if (!Number.isNaN(resets)) {
    // A reset that has passed says the share is old, so that word stays in the short form.
    if (resets <= now) parts.push(form === 'short' ? 'due' : 'reset due')
    else if (form !== 'short') parts.push(form === 'full' ? `resets ${span(resets - now)}` : span(resets - now))
  }
  return parts.join(' ')
}

export function contextText(tokens: number, reading: Reading, lines: Lines, isShort = false): string {
  const size = `ctx ${compact(tokens)}`
  if (isSmallWindow(reading, lines)) return `${size}/${compact(reading.window)}`
  switch (zoneOf(tokens, lines)) {
    case 'limit':
      return isShort ? `${size} PAST ${compact(lines.limit)}` : `${size}, PAST LIMIT ${compact(lines.limit)}`
    case 'handoff':
      return isShort
        ? `${size} past ${compact(lines.handoff)}`
        : `${size}, past handoff line, limit ${compact(lines.limit)}`
    default:
      return isShort ? `${size}/${compact(lines.handoff)}` : `${size}, handoff at ${compact(lines.handoff)}`
  }
}

/**
 * A model id as a short name: "claude-sample-4-2-20300101" -> "sample 4.2". What
 * a provider puts around the name goes; an id of another shape stays as it is.
 */
export function modelName(id: string): string {
  const bare = id
    .replace(/^.*\//, '')
    .replace(/\[[^\]]*\]$/, '')
    .replace(/@.*$/, '')
    .replace(/-v\d+(:\d+)?$/, '')
    .replace(/-(\d{8}|latest)$/, '')
  const family = /(?:^|\.)claude-(.+)$/.exec(bare)?.[1]
  const name = family === undefined ? bare || id : family.replace(/(\d)-(?=\d)/g, '$1.').replace(/-/g, ' ')
  return name.length > MAX_MODEL_NAME ? `${name.slice(0, MAX_MODEL_NAME - 1)}…` : name
}

function effortText(effort: Setting['effort']): string {
  if (effort === null) return ''
  return typeof effort === 'number' ? `effort ${effort}` : effort
}

function settingText(setting: Setting): string {
  return [modelName(setting.model), effortText(setting.effort)].filter(part => part !== '').join(' ')
}

/** The model and the effort sent; in a turn that changed either, also what it was before. */
export function modelText(sent: Sent, isShort = false): string {
  const { now, before } = sent
  if (!isChanged(sent)) return settingText(now)
  if (isShort) return `${settingText(now)}, new`
  if (now.model === before.model) return `${settingText(now)}, was ${effortText(before.effort) || 'no effort'}`
  // Two ids can share a short name (a dated one and an undated one): the whole id tells them apart.
  const was = settingText(before) === settingText(now) ? before.model : settingText(before)
  return `${settingText(now)}, was ${was}`
}

/**
 * The cost, never without "est.". Beside plan windows it also says it is at list
 * price, since there it is no charge. Null when nothing has been spent.
 */
export function costText(reading: Reading, isShort = false): string | null {
  const usd = reading.costUsd
  if (usd === null || usd <= 0) return null
  const amount = usd < 0.01 ? '<$0.01' : usd >= 100 ? `$${Math.round(usd)}` : `$${usd.toFixed(2)}`
  const label = reading.planWindows.length === 0 ? 'est.' : isShort ? 'list est.' : 'list-price est.'
  if (!reading.hasUnknownPrice) return `${amount} ${label}`
  return isShort ? `${amount}? ${label}` : `${amount} ${label}, a price unknown`
}

type Shape = {
  plan: PlanForm | 'fullest'
  isContextShort: boolean
  cost: 'full' | 'short' | 'none'
  model: 'full' | 'short' | 'none'
  isContextAlone: boolean
  isCostOut: boolean
}

const WIDEST: Shape = {
  plan: 'full',
  isContextShort: false,
  cost: 'full',
  model: 'full',
  isContextAlone: false,
  isCostOut: false,
}

// What goes as the room shrinks, least useful first. Each step is on top of the ones above it.
const STEPS: readonly Partial<Shape>[] = [
  { cost: 'short' },
  { isContextShort: true },
  { plan: 'mid' },
  { model: 'short' },
  { plan: 'short' },
  { cost: 'none' },
  { plan: 'bare' },
  { plan: 'fullest' },
  { model: 'none' },
  { isContextAlone: true },
  // What is left after the last step may be cut by the terminal, and a cut would take the "est." off a cost.
  { isCostOut: true },
]

function segmentsIn(shape: Shape, { reading, sent }: Figures, lines: Lines, now: number): Segment[] {
  const context: Segment[] = []
  const plan: Segment[] = []
  const cost: Segment[] = []
  const model: Segment[] = []

  if (reading !== null) {
    if (reading.tokens !== null) {
      const text = contextText(reading.tokens, reading, lines, shape.isContextShort)
      context.push({ text, ...contextTone(reading, lines) })
    }
    const most = Math.max(...reading.planWindows.map(one => one.percentUsed))
    const windows =
      shape.plan === 'fullest' ? reading.planWindows.filter(one => one.percentUsed === most).slice(0, 1) : reading.planWindows
    const form = shape.plan === 'fullest' ? 'bare' : shape.plan
    for (const one of windows) plan.push({ text: planText(one, now, form), tone: planTone(one, now), isBold: false })

    // Off a plan the cost is what is being spent, so it stays until it does not fit by itself.
    const isOnPlan = reading.planWindows.length > 0
    const isLeftOut = shape.isCostOut || (isOnPlan && shape.cost === 'none')
    const text = isLeftOut ? null : costText(reading, shape.cost !== 'full')
    if (text !== null) cost.push({ text, tone: isOnPlan ? 'subtle' : null, isBold: false })
  }
  if (sent !== null && shape.model !== 'none') {
    const hasChanged = isChanged(sent)
    const text = modelText(sent, shape.model === 'short')
    model.push({ text, tone: hasChanged ? 'suggestion' : null, isBold: hasChanged })
  }

  if (shape.isContextAlone && context.length > 0) return context
  // The budget being spent leads: the plan windows, or the cost where there are none.
  return plan.length > 0 ? [...plan, ...context, ...model, ...cost] : [...cost, ...context, ...model]
}

export function widthOf(segments: readonly Segment[]): number {
  const texts = segments.reduce((sum, one) => sum + columnsOf(one.text), 0)
  return texts + SEPARATOR.length * Math.max(0, segments.length - 1)
}

/**
 * The columns the meter may take: three quarters of the row, so the hints beside
 * it keep a place, less what is already drawn in the same spot.
 */
export function roomIn(columns: number | undefined, taken: number): number {
  const room = Math.floor((columns ?? DEFAULT_COLUMNS) * 0.75)
  return room - (taken > 0 ? taken + SEPARATOR.length : 0)
}

/**
 * The meter, one segment per part so each takes its own color, in the widest form
 * that fits `room`. Where none fits, the context or a plan window is given all the
 * same, for the terminal to cut; a cost never is.
 */
export function meterSegments(figures: Figures, lines: Lines, now: number, room: number): Segment[] {
  let shape = WIDEST
  let segments = segmentsIn(shape, figures, lines, now)
  for (const step of STEPS) {
    if (widthOf(segments) <= room) break
    shape = { ...shape, ...step }
    segments = segmentsIn(shape, figures, lines, now)
  }
  return segments
}

export function bandText(reading: Reading, lines: Lines): string | null {
  const tokens = compact(reading.tokens ?? 0)
  switch (passedLine(reading, lines)) {
    case 'limit':
      return `Context is ${tokens}, past the ${compact(lines.limit)} limit. Hand off now: ask for a handoff note, then start a fresh session.`
    case 'handoff':
      return `Context is ${tokens}, past the ${compact(lines.handoff)} handoff line. Ask for a handoff note and start fresh, or /compact.`
    default:
      return null
  }
}

export function toastText(tokens: number, line: Line): string {
  return `Context ${compact(tokens)}: past the ${line === 'limit' ? 'limit' : 'handoff line'}`
}
