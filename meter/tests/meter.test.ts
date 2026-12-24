import { describe, expect, test } from 'claude-code/testing'

import { contextTone, isEmpty, linesFrom, paceOf, passedLine, planTone, toReading, zoneOf } from '../hooks/meter'
import { bandText, compact, contextText, footerSegments, planText, span, statusText, toastText } from '../hooks/text'
import type { Reading } from '../types'

const HOUR = 3_600_000
const NOW = Date.parse('2030-01-15T12:00:00.000Z')
const LINES = { handoff: 300_000, limit: 360_000 }

const at = (ms: number) => new Date(NOW + ms).toISOString()

function reading(tokens: number | null, window = 1_000_000): Reading {
  return { tokens, window, planWindows: [], costUsd: null }
}

describe('options', () => {
  test('a usable token count is taken, as a number or as digits', () => {
    expect(linesFrom({ handoffTokens: 100_000, limitTokens: 150_000 })).toEqual({ handoff: 100_000, limit: 150_000 })
    expect(linesFrom({ handoffTokens: '100000', limitTokens: '150000' })).toEqual({ handoff: 100_000, limit: 150_000 })
  })

  test('an unusable token count falls back to the default', () => {
    expect(linesFrom({})).toEqual(LINES)
    for (const bad of ['100k', '', ' ', 0, -5, Number.NaN, Number.POSITIVE_INFINITY, null, true, [100_000]]) {
      expect(linesFrom({ handoffTokens: bad, limitTokens: bad })).toEqual(LINES)
    }
  })

  test('a limit below the handoff line is raised to it', () => {
    expect(linesFrom({ handoffTokens: 200_000, limitTokens: 50_000 })).toEqual({ handoff: 200_000, limit: 200_000 })
    expect(linesFrom({ handoffTokens: 500_000 })).toEqual({ handoff: 500_000, limit: 500_000 })
  })
})

describe('the reading', () => {
  test('carries what the session reports, and null for what it does not', () => {
    expect(
      toReading({
        context: { tokens: 40_000, window: 200_000, percent: 20 },
        rateLimits: [{ kind: 'five_hour', percentUsed: 12.5, resetsAt: at(HOUR) }, { kind: 'spend_limit', percentUsed: 3 }],
        cost: { usd: 1.25 },
      }),
    ).toEqual({
      tokens: 40_000,
      window: 200_000,
      planWindows: [
        { kind: 'five_hour', percentUsed: 12.5, resetsAt: at(HOUR) },
        { kind: 'spend_limit', percentUsed: 3, resetsAt: null },
      ],
      costUsd: 1.25,
    })
    expect(toReading({ context: { window: 200_000 }, rateLimits: [] })).toEqual(reading(null, 200_000))
  })

  test('is empty only with neither a context figure nor a plan window', () => {
    expect(isEmpty(reading(null))).toBe(true)
    expect(isEmpty(reading(5000))).toBe(false)
    expect(isEmpty({ ...reading(null), planWindows: [{ kind: 'five_hour', percentUsed: 1, resetsAt: null }] })).toBe(false)
  })
})

describe('zones and pace', () => {
  test('each zone starts at its line, and "near" at nine tenths of the handoff line', () => {
    expect(zoneOf(null, LINES)).toBe('unknown')
    expect(zoneOf(269_999, LINES)).toBe('ok')
    expect(zoneOf(270_000, LINES)).toBe('near')
    expect(zoneOf(299_999, LINES)).toBe('near')
    expect(zoneOf(300_000, LINES)).toBe('handoff')
    expect(zoneOf(359_999, LINES)).toBe('handoff')
    expect(zoneOf(360_000, LINES)).toBe('limit')
  })

  test('a line is passed only where the window reaches beyond the handoff line', () => {
    expect(passedLine(reading(299_999), LINES)).toBe(null)
    expect(passedLine(reading(300_000), LINES)).toBe('handoff')
    expect(passedLine(reading(360_000), LINES)).toBe('limit')
    expect(passedLine(reading(null), LINES)).toBe(null)
    expect(passedLine(reading(300_000, 300_000), LINES)).toBe(null)
  })

  test('pace compares used with elapsed', () => {
    // Five-hour window, one hour left: 80% elapsed.
    expect(paceOf({ kind: 'five_hour', percentUsed: 91, resetsAt: at(HOUR) }, NOW)).toBe('fast')
    expect(paceOf({ kind: 'five_hour', percentUsed: 89, resetsAt: at(HOUR) }, NOW)).toBe(null)
    // Seven-day window, one day left: headroom about to expire, until less than 40% is left.
    expect(paceOf({ kind: 'seven_day', percentUsed: 60, resetsAt: at(24 * HOUR) }, NOW)).toBe('spare')
    expect(paceOf({ kind: 'seven_day', percentUsed: 61, resetsAt: at(24 * HOUR) }, NOW)).toBe(null)
    // Two days left is not yet the last fifth.
    expect(paceOf({ kind: 'seven_day', percentUsed: 60, resetsAt: at(48 * HOUR) }, NOW)).toBe(null)
  })

  test('no pace for a window of unknown length, or without a reset still to come', () => {
    expect(paceOf({ kind: 'spend_limit', percentUsed: 99, resetsAt: at(HOUR) }, NOW)).toBe(null)
    expect(paceOf({ kind: 'five_hour', percentUsed: 99, resetsAt: null }, NOW)).toBe(null)
    expect(paceOf({ kind: 'five_hour', percentUsed: 99, resetsAt: 'soon' }, NOW)).toBe(null)
    expect(paceOf({ kind: 'seven_day', percentUsed: 20, resetsAt: at(-60_000) }, NOW)).toBe(null)
  })
})

describe('tones', () => {
  test('context color follows the zones, or how full a small window is', () => {
    expect(contextTone(reading(null), LINES)).toEqual({ tone: 'subtle', isBold: false })
    expect(contextTone(reading(100_000), LINES)).toEqual({ tone: 'success', isBold: false })
    expect(contextTone(reading(275_000), LINES)).toEqual({ tone: 'warning', isBold: false })
    expect(contextTone(reading(310_000), LINES)).toEqual({ tone: 'warning', isBold: true })
    expect(contextTone(reading(365_000), LINES)).toEqual({ tone: 'error', isBold: true })
    expect(contextTone(reading(159_000, 200_000), LINES)).toEqual({ tone: 'success', isBold: false })
    expect(contextTone(reading(160_000, 200_000), LINES)).toEqual({ tone: 'warning', isBold: false })
    expect(contextTone(reading(190_000, 200_000), LINES)).toEqual({ tone: 'error', isBold: true })
  })

  test('plan-window color: spent, fast, three-quarters used, spare, fine', () => {
    expect(planTone({ kind: 'spend_limit', percentUsed: 90, resetsAt: null }, NOW)).toBe('error')
    // 3h left of 5h = 40% elapsed; 60% used runs 20 points ahead.
    expect(planTone({ kind: 'five_hour', percentUsed: 60, resetsAt: at(3 * HOUR) }, NOW)).toBe('warning')
    expect(planTone({ kind: 'spend_limit', percentUsed: 75, resetsAt: null }, NOW)).toBe('warning')
    // 12h left of 7d, half unused: expires at the reset.
    expect(planTone({ kind: 'seven_day', percentUsed: 50, resetsAt: at(12 * HOUR) }, NOW)).toBe('suggestion')
    expect(planTone({ kind: 'seven_day', percentUsed: 30, resetsAt: at(120 * HOUR) }, NOW)).toBe('success')
  })
})

describe('texts', () => {
  test('token counts and durations are short', () => {
    expect(compact(950)).toBe('950')
    expect(compact(182_400)).toBe('182k')
    expect(compact(999_400)).toBe('999k')
    expect(compact(999_600)).toBe('1M')
    expect(compact(1_500_000)).toBe('1.5M')
    expect(span(0)).toBe('now')
    expect(span(45 * 60_000)).toBe('45m')
    expect(span(3 * HOUR + 5 * 60_000)).toBe('3h05m')
    expect(span(52 * HOUR)).toBe('2d4h')
  })

  test('the context names the line it is heading for, or the window when that is small', () => {
    expect(contextText(reading(182_000), LINES)).toBe('ctx 182k, handoff at 300k')
    expect(contextText(reading(312_000), LINES)).toBe('ctx 312k, past handoff line, limit 360k')
    expect(contextText(reading(372_000), LINES)).toBe('ctx 372k, PAST LIMIT 360k')
    expect(contextText(reading(150_000, 200_000), LINES)).toBe('ctx 150k/200k')
    expect(contextText(reading(null, 200_000), LINES)).toBe('ctx -/200k')
  })

  test('a plan window reads as its name, use, pace and reset', () => {
    expect(planText({ kind: 'five_hour', percentUsed: 93, resetsAt: at(HOUR) }, NOW)).toBe('5h 93% fast resets 1h00m')
    expect(planText({ kind: 'seven_day', percentUsed: 50, resetsAt: at(24 * HOUR) }, NOW)).toBe('7d 50% spare resets 24h00m')
    expect(planText({ kind: 'five_hour', percentUsed: 40, resetsAt: at(-60_000) }, NOW)).toBe('5h 40% reset due')
    expect(planText({ kind: 'spend_limit', percentUsed: 12.5, resetsAt: null }, NOW)).toBe('spend 12.5%')
    expect(planText({ kind: 'thirty_day', percentUsed: 7, resetsAt: null }, NOW)).toBe('thirty_day 7%')
  })

  test('the status line is the footer parts and then the cost, marked an estimate', () => {
    const full: Reading = {
      tokens: 90_000,
      window: 1_000_000,
      planWindows: [
        { kind: 'five_hour', percentUsed: 42, resetsAt: at(3 * HOUR) },
        { kind: 'seven_day', percentUsed: 61, resetsAt: null },
      ],
      costUsd: 2.5,
    }
    const parts = ['ctx 90k, handoff at 300k', '5h 42% resets 3h00m', '7d 61%']
    expect(footerSegments(full, LINES, NOW).map(one => one.text)).toEqual(parts)
    expect(statusText(full, LINES, NOW)).toBe([...parts, '$2.50 est.'].join(' · '))
    expect(statusText({ ...full, costUsd: 0 }, LINES, NOW)).toBe(parts.join(' · '))
    expect(statusText({ ...full, costUsd: null }, LINES, NOW)).toBe(parts.join(' · '))
  })

  test('the band and the toast say which line was passed', () => {
    expect(bandText(reading(200_000), LINES)).toBe(null)
    expect(bandText(reading(199_000, 200_000), LINES)).toBe(null)
    expect(bandText(reading(310_000), LINES)).toBe(
      'Context is 310k, past the 300k handoff line. Ask for a handoff note and start fresh, or /compact.',
    )
    expect(bandText(reading(370_000), LINES)).toBe(
      'Context is 370k, past the 360k limit. Hand off now: ask for a handoff note, then start a fresh session.',
    )
    expect(toastText(310_000, 'handoff')).toBe('Context 310k: past the handoff line')
    expect(toastText(370_000, 'limit')).toBe('Context 370k: past the limit')
  })
})
