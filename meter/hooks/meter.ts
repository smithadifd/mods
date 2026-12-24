// The arithmetic: options, the reading, zones, pace and tones. No words and no
// elements here; `text.ts` words a reading and `draw.tsx` draws it.
import type { SessionUsage, TurnStepInput } from 'claude-code'

import type { Line, PlanWindow, Reading, Sent, Setting, Zone } from '../types'

const HOUR_MS = 3_600_000

export const DEFAULT_HANDOFF = 300_000
export const DEFAULT_LIMIT = 360_000

// Length of each plan window, used to turn "resets in X" into how much of the
// window has elapsed. A kind not listed here gets no pace word.
const WINDOW_MS: Record<string, number> = {
  five_hour: 5 * HOUR_MS,
  seven_day: 7 * 24 * HOUR_MS,
}

export type Lines = { handoff: number; limit: number }

export type Pace = 'fast' | 'spare' | null

export type Tone = 'success' | 'warning' | 'error' | 'suggestion' | 'subtle'

/** A token count from an option: a positive number, or digits typed as text. Anything else is the default. */
function tokensFrom(value: unknown, fallback: number): number {
  if (typeof value !== 'number' && typeof value !== 'string') return fallback
  const tokens = Number(value)
  return Number.isFinite(tokens) && tokens > 0 ? tokens : fallback
}

export function linesFrom(options: Readonly<Record<string, unknown>>): Lines {
  const handoff = tokensFrom(options.handoffTokens, DEFAULT_HANDOFF)
  // A limit set below the handoff line would skip the handoff zone: raise it to the line.
  return { handoff, limit: Math.max(tokensFrom(options.limitTokens, DEFAULT_LIMIT), handoff) }
}

export function toReading(usage: Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'>): Reading {
  return {
    tokens: usage.context.tokens ?? null,
    window: usage.context.window,
    planWindows: usage.rateLimits.map(one => ({
      kind: one.kind,
      percentUsed: one.percentUsed,
      resetsAt: one.resetsAt ?? null,
    })),
    costUsd: usage.cost?.usd ?? null,
    hasUnknownPrice: usage.cost?.hasUnknownPrice === true,
  }
}

function isSameSetting(one: Setting, other: Setting): boolean {
  return one.model === other.model && one.effort === other.effort
}

/** What was sent, after one more request; the same object where the request asked for nothing new. */
export function nextSent(previous: Sent | null, step: Pick<TurnStepInput, 'turnId' | 'model' | 'effort'>): Sent {
  const now: Setting = { model: step.model, effort: step.effort ?? null }
  if (previous === null) return { turnId: step.turnId, now, before: now }
  // A new turn is compared with how the last one ended, so a change is news for one turn.
  if (previous.turnId !== step.turnId) return { turnId: step.turnId, now, before: previous.now }
  return isSameSetting(previous.now, now) ? previous : { ...previous, now }
}

/** The turn asks for another model or effort than the turn before it did. */
export function isChanged(sent: Sent): boolean {
  return !isSameSetting(sent.now, sent.before)
}

/** The session compacts before it can reach the handoff line, so the window itself is the measure. */
export function isSmallWindow(reading: Reading, lines: Lines): boolean {
  return reading.window <= lines.handoff
}

export function zoneOf(tokens: number | null, lines: Lines): Zone {
  if (tokens === null) return 'unknown'
  if (tokens >= lines.limit) return 'limit'
  if (tokens >= lines.handoff) return 'handoff'
  if (tokens >= lines.handoff * 0.9) return 'near'
  return 'ok'
}

/** The line the context has passed, or null: what the band and the toast speak of. */
export function passedLine(reading: Reading, lines: Lines): Line | null {
  if (isSmallWindow(reading, lines)) return null
  const zone = zoneOf(reading.tokens, lines)
  return zone === 'handoff' || zone === 'limit' ? zone : null
}

/** How far up a line is, so that two can be compared; 0 is under both. */
export function rankOf(line: Line | null): number {
  if (line === null) return 0
  return line === 'handoff' ? 1 : 2
}

/** The share used as it is drawn. Colors and pace words go by it, so that they agree with the figure beside them. */
export function shownPercent(planWindow: PlanWindow): number {
  return Math.round(planWindow.percentUsed)
}

/**
 * Compares how much of a plan window is used with how much of it has elapsed.
 * "fast": usage runs ten or more points ahead of a straight line to the reset.
 * "spare": the last fifth of the window with at least 40% left, which expires
 * unused at the reset.
 */
export function paceOf(planWindow: PlanWindow, now: number): Pace {
  const length = WINDOW_MS[planWindow.kind]
  if (length === undefined || planWindow.resetsAt === null) return null
  const resets = Date.parse(planWindow.resetsAt)
  // A reset already passed means this reading is stale: no pace until a new one.
  if (Number.isNaN(resets) || resets <= now) return null
  const left = Math.min(resets - now, length)
  const elapsedPercent = (1 - left / length) * 100
  const used = shownPercent(planWindow)
  if (used - elapsedPercent >= 10) return 'fast'
  if (left / length <= 0.2 && 100 - used >= 40) return 'spare'
  return null
}

/** Context color: by the zones, or by how full the window is when it is a small one. */
export function contextTone(reading: Reading, lines: Lines): { tone: Tone; isBold: boolean } {
  if (reading.tokens === null) return { tone: 'subtle', isBold: false }
  if (isSmallWindow(reading, lines)) {
    const full = reading.tokens / reading.window
    if (full >= 0.95) return { tone: 'error', isBold: true }
    return { tone: full >= 0.8 ? 'warning' : 'success', isBold: false }
  }
  switch (zoneOf(reading.tokens, lines)) {
    case 'limit':
      return { tone: 'error', isBold: true }
    case 'handoff':
      return { tone: 'warning', isBold: true }
    case 'near':
      return { tone: 'warning', isBold: false }
    default:
      return { tone: 'success', isBold: false }
  }
}

/**
 * Plan-window color: red when nearly spent, yellow when running ahead of the
 * reset or three-quarters used, blue when headroom will expire unused.
 */
export function planTone(planWindow: PlanWindow, now: number): Tone {
  const used = shownPercent(planWindow)
  if (used >= 90) return 'error'
  const pace = paceOf(planWindow, now)
  if (pace === 'fast' || used >= 75) return 'warning'
  if (pace === 'spare') return 'suggestion'
  return 'success'
}
