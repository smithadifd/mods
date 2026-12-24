// The words: a reading as the short texts a person reads.
import type { PlanWindow, Reading } from '../types'
import { contextTone, isSmallWindow, paceOf, passedLine, planTone, zoneOf } from './meter'
import type { Lines, Tone } from './meter'

const LABEL: Record<string, string> = {
  five_hour: '5h',
  seven_day: '7d',
  spend_limit: 'spend',
}

export type Segment = { text: string; tone: Tone; isBold: boolean }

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

export function planText(planWindow: PlanWindow, now: number): string {
  const label = LABEL[planWindow.kind] ?? planWindow.kind
  const pace = paceOf(planWindow, now)
  const resets = planWindow.resetsAt === null ? Number.NaN : Date.parse(planWindow.resetsAt)
  const reset = Number.isNaN(resets) ? '' : resets <= now ? ' reset due' : ` resets ${span(resets - now)}`
  return `${label} ${planWindow.percentUsed}%${pace === null ? '' : ` ${pace}`}${reset}`
}

export function contextText(reading: Reading, lines: Lines): string {
  if (reading.tokens === null) return `ctx -/${compact(reading.window)}`
  const tokens = compact(reading.tokens)
  if (isSmallWindow(reading, lines)) return `ctx ${tokens}/${compact(reading.window)}`
  switch (zoneOf(reading.tokens, lines)) {
    case 'limit':
      return `ctx ${tokens}, PAST LIMIT ${compact(lines.limit)}`
    case 'handoff':
      return `ctx ${tokens}, past handoff line, limit ${compact(lines.limit)}`
    default:
      return `ctx ${tokens}, handoff at ${compact(lines.handoff)}`
  }
}

/** The footer's meter: one segment per part, so each takes its own color. The cost is not in it. */
export function footerSegments(reading: Reading, lines: Lines, now: number): Segment[] {
  return [
    { text: contextText(reading, lines), ...contextTone(reading, lines) },
    ...reading.planWindows.map(one => ({ text: planText(one, now), tone: planTone(one, now), isBold: false })),
  ]
}

/** The same parts as one plain line, and the cost once there is one. */
export function statusText(reading: Reading, lines: Lines, now: number): string {
  const parts = footerSegments(reading, lines, now).map(segment => segment.text)
  if (reading.costUsd !== null && reading.costUsd > 0) parts.push(`$${reading.costUsd.toFixed(2)} est.`)
  return parts.join(' · ')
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

export function toastText(tokens: number, line: 'handoff' | 'limit'): string {
  return `Context ${compact(tokens)}: past the ${line === 'limit' ? 'limit' : 'handoff line'}`
}
