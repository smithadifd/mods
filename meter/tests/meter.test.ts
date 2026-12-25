import { describe, expect, test } from 'claude-code/testing'

import { drawnWidth, printedWidth } from '../hooks/draw'
import { contextTone, isChanged, linesFrom, nextSent, paceOf, passedLine, planTone, rankOf, toReading, zoneOf } from '../hooks/meter'
import { bandText, columnsOf, compact, contextText, costText, meterSegments, modelName, modelText, planText, roomIn, span, toastText, widthOf } from '../hooks/text'
import type { Reading, Sent, Setting } from '../types'

const HOUR = 3_600_000
const NOW = Date.parse('2030-01-15T12:00:00.000Z')
const LINES = { handoff: 300_000, limit: 360_000 }

const at = (ms: number) => new Date(NOW + ms).toISOString()

function reading(tokens: number | null, window = 1_000_000): Reading {
  return { tokens, window, planWindows: [], costUsd: null, hasUnknownPrice: false }
}

const HIGH: Setting = { model: 'claude-sample-4-2', effort: 'high' }

function sentAs(now: Setting, before: Setting = now): Sent {
  return { turnId: 'turn-1', now, before }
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
        cost: { usd: 1.25, hasUnknownPrice: true },
      }),
    ).toEqual({
      tokens: 40_000,
      window: 200_000,
      planWindows: [
        { kind: 'five_hour', percentUsed: 12.5, resetsAt: at(HOUR) },
        { kind: 'spend_limit', percentUsed: 3, resetsAt: null },
      ],
      costUsd: 1.25,
      hasUnknownPrice: true,
    })
    expect(toReading({ context: { window: 200_000 }, rateLimits: [] })).toEqual(reading(null, 200_000))
    expect(toReading({ context: { window: 200_000 }, rateLimits: [], cost: { usd: 1 } }).hasUnknownPrice).toBe(false)
  })
})

describe('what was sent', () => {
  const step = (turnId: string, model: string, effort?: 'low' | 'high' | number) =>
    effort === undefined ? { turnId, model } : { turnId, model, effort }

  test('a session starts with nothing to compare, so its first request is no change', () => {
    const first = nextSent(null, step('a', 'claude-sample-4-2', 'high'))
    expect(first).toEqual({ turnId: 'a', now: HIGH, before: HIGH })
    expect(isChanged(first)).toBe(false)
  })

  test('a change lasts the turn it came in, over all its requests, and ends with the next turn', () => {
    const first = nextSent(null, step('a', 'claude-sample-4-2', 'high'))
    const second = nextSent(first, step('b', 'claude-sample-4-2', 'low'))
    expect(isChanged(second)).toBe(true)
    expect(second.before).toEqual(HIGH)
    // The same request again is the same object, so nothing is written for it.
    expect(nextSent(second, step('b', 'claude-sample-4-2', 'low'))).toBe(second)
    const third = nextSent(second, step('c', 'claude-sample-4-2', 'low'))
    expect(isChanged(third)).toBe(false)
  })

  test('a change inside a turn is one too, against how the turn before ended', () => {
    const first = nextSent(null, step('a', 'claude-sample-4-2', 'high'))
    const fellBack = nextSent(first, step('a', 'claude-other-3', 'high'))
    expect(isChanged(fellBack)).toBe(true)
    expect(fellBack.before).toEqual(HIGH)
    expect(isChanged(nextSent(fellBack, step('a', 'claude-sample-4-2', 'high')))).toBe(false)
    expect(isChanged(nextSent(fellBack, step('b', 'claude-other-3', 'high')))).toBe(false)
  })

  test('no effort is kept as none, and a number as a number', () => {
    expect(nextSent(null, step('a', 'claude-plain-1')).now).toEqual({ model: 'claude-plain-1', effort: null })
    expect(nextSent(null, step('a', 'claude-plain-1', 40)).now.effort).toBe(40)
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

  test('the limit is above the handoff line, and both above none', () => {
    expect([rankOf(null), rankOf('handoff'), rankOf('limit')]).toEqual([0, 1, 2])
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

  test('plan-window color goes by the share that is drawn', () => {
    const drawn = (percentUsed: number) => {
      const one = { kind: 'spend_limit', percentUsed, resetsAt: null }
      return [planText(one, NOW), planTone(one, NOW)]
    }
    expect([89.4, 89.5, 89.6].map(drawn)).toEqual([
      ['spend 89%', 'warning'],
      ['spend 90%', 'error'],
      ['spend 90%', 'error'],
    ])
    expect([74.4, 74.5, 74.6].map(drawn)).toEqual([
      ['spend 74%', 'success'],
      ['spend 75%', 'warning'],
      ['spend 75%', 'warning'],
    ])
  })

  test('"fast" goes by the share that is drawn', () => {
    // Two hours left of five: 60% elapsed, so 70% is ten points ahead.
    const drawn = (percentUsed: number) => {
      const one = { kind: 'five_hour', percentUsed, resetsAt: at(2 * HOUR) }
      return [planText(one, NOW, 'short'), planTone(one, NOW)]
    }
    expect([69.4, 69.5, 69.6].map(drawn)).toEqual([
      ['5h 69%', 'success'],
      ['5h 70% fast', 'warning'],
      ['5h 70% fast', 'warning'],
    ])
  })

  test('"spare" goes by the share that is drawn', () => {
    // One day left of seven, with 40% unused at 60%.
    const drawn = (percentUsed: number) => {
      const one = { kind: 'seven_day', percentUsed, resetsAt: at(24 * HOUR) }
      return [planText(one, NOW, 'short'), planTone(one, NOW)]
    }
    expect([60.4, 60.5, 60.6].map(drawn)).toEqual([
      ['7d 60% spare', 'suggestion'],
      ['7d 61%', 'success'],
      ['7d 61%', 'success'],
    ])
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
    const text = (tokens: number, window?: number) =>
      [false, true].map(isShort => contextText(tokens, reading(tokens, window), LINES, isShort))
    expect(text(182_000)).toEqual(['ctx 182k, handoff at 300k', 'ctx 182k/300k'])
    expect(text(312_000)).toEqual(['ctx 312k, past handoff line, limit 360k', 'ctx 312k past 300k'])
    expect(text(372_000)).toEqual(['ctx 372k, PAST LIMIT 360k', 'ctx 372k PAST 360k'])
    expect(text(150_000, 200_000)).toEqual(['ctx 150k/200k', 'ctx 150k/200k'])
  })

  test('a plan window reads as its name, use, pace and reset', () => {
    expect(planText({ kind: 'five_hour', percentUsed: 93, resetsAt: at(HOUR) }, NOW)).toBe('5h 93% fast resets 1h00m')
    expect(planText({ kind: 'seven_day', percentUsed: 50, resetsAt: at(24 * HOUR) }, NOW)).toBe('7d 50% spare resets 24h00m')
    expect(planText({ kind: 'five_hour', percentUsed: 40, resetsAt: at(-60_000) }, NOW)).toBe('5h 40% reset due')
    expect(planText({ kind: 'thirty_day', percentUsed: 7, resetsAt: null }, NOW)).toBe('thirty_day 7%')
  })

  test('a plan window gives up its reset time and then its pace', () => {
    const fast = { kind: 'five_hour', percentUsed: 93, resetsAt: at(HOUR) }
    expect(planText(fast, NOW, 'mid')).toBe('5h 93% fast 1h00m')
    expect(planText(fast, NOW, 'short')).toBe('5h 93% fast')
    expect(planText(fast, NOW, 'bare')).toBe('5h 93%')
    const stale = { kind: 'five_hour', percentUsed: 40, resetsAt: at(-60_000) }
    expect(planText(stale, NOW, 'mid')).toBe('5h 40% reset due')
    expect(planText(stale, NOW, 'short')).toBe('5h 40% due')
  })

  test('a share with a fraction is rounded', () => {
    expect(planText({ kind: 'spend_limit', percentUsed: 12.5, resetsAt: null }, NOW)).toBe('spend 13%')
    expect(planText({ kind: 'spend_limit', percentUsed: 23.4, resetsAt: null }, NOW)).toBe('spend 23%')
  })

  test('a model id reads as a short name, and one of another shape as it is', () => {
    expect(modelName('claude-sample-4-2')).toBe('sample 4.2')
    expect(modelName('claude-sample-4-2-20300101')).toBe('sample 4.2')
    expect(modelName('claude-sample-4-2[1m]')).toBe('sample 4.2')
    expect(modelName('claude-3-1-sample-latest')).toBe('3.1 sample')
    expect(modelName('eu.vendor.claude-sample-4-2-20300101-v1:0')).toBe('sample 4.2')
    expect(modelName('claude-sample-4-2@20300101')).toBe('sample 4.2')
    expect(modelName('team/house-model')).toBe('house-model')
    expect(modelName('a-model-with-quite-a-long-name')).toBe('a-model-with-quite-…')
  })

  test('the effort follows the model, and is left out where none was sent', () => {
    expect(modelText(sentAs(HIGH))).toBe('sample 4.2 high')
    expect(modelText(sentAs({ ...HIGH, effort: 40 }))).toBe('sample 4.2 effort 40')
    expect(modelText(sentAs({ ...HIGH, effort: null }))).toBe('sample 4.2')
  })

  test('a change says what it was before, or only that it is new where there is no room', () => {
    const other: Setting = { model: 'claude-other-3', effort: 'low' }
    expect(modelText(sentAs(HIGH, { ...HIGH, effort: 'low' }))).toBe('sample 4.2 high, was low')
    expect(modelText(sentAs(HIGH, { ...HIGH, effort: null }))).toBe('sample 4.2 high, was no effort')
    expect(modelText(sentAs(HIGH, other))).toBe('sample 4.2 high, was other 3 low')
    expect(modelText(sentAs(HIGH, { ...HIGH, model: 'claude-sample-4-2[1m]' }))).toBe('sample 4.2 high, was claude-sample-4-2[1m]')
    expect(modelText(sentAs(HIGH, other), true)).toBe('sample 4.2 high, new')
  })

  test('the cost is always an estimate, at list price beside plan windows', () => {
    const onPlan = [{ kind: 'five_hour', percentUsed: 10, resetsAt: null }]
    const cost = (costUsd: number | null, more: Partial<Reading> = {}) =>
      [false, true].map(isShort => costText({ ...reading(null), costUsd, ...more }, isShort))
    expect(cost(2.5)).toEqual(['$2.50 est.', '$2.50 est.'])
    expect(cost(2.5, { planWindows: onPlan })).toEqual(['$2.50 list-price est.', '$2.50 list est.'])
    expect(cost(0.004)).toEqual(['<$0.01 est.', '<$0.01 est.'])
    expect(cost(123.4)).toEqual(['$123 est.', '$123 est.'])
    expect(cost(0)).toEqual([null, null])
    expect(cost(null)).toEqual([null, null])
  })

  test('a cost with an unknown price in it is marked', () => {
    const cost = { ...reading(null), costUsd: 2.5, hasUnknownPrice: true }
    expect(costText(cost)).toBe('$2.50 est., a price unknown')
    expect(costText(cost, true)).toBe('$2.50? est.')
    const onPlan = { ...cost, planWindows: [{ kind: 'five_hour', percentUsed: 10, resetsAt: null }] }
    expect(costText(onPlan)).toBe('$2.50 list-price est., a price unknown')
    expect(costText(onPlan, true)).toBe('$2.50? list est.')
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

describe('fitting the row', () => {
  const FULL: Reading = {
    tokens: 182_000,
    window: 1_000_000,
    planWindows: [
      { kind: 'five_hour', percentUsed: 42, resetsAt: at(3 * HOUR) },
      { kind: 'seven_day', percentUsed: 61, resetsAt: at(52 * HOUR) },
    ],
    costUsd: 2.5,
    hasUnknownPrice: false,
  }
  const line = (figures: { reading: Reading | null; sent: Sent | null }, room: number) =>
    meterSegments(figures, LINES, NOW, room)
      .map(one => one.text)
      .join(' · ')

  test('the least useful part goes first as the room shrinks', () => {
    const steps = [
      '5h 42% resets 3h00m · 7d 61% resets 2d4h · ctx 182k, handoff at 300k · sample 4.2 high, was low · $2.50 list-price est.',
      '5h 42% resets 3h00m · 7d 61% resets 2d4h · ctx 182k, handoff at 300k · sample 4.2 high, was low · $2.50 list est.',
      '5h 42% resets 3h00m · 7d 61% resets 2d4h · ctx 182k/300k · sample 4.2 high, was low · $2.50 list est.',
      '5h 42% 3h00m · 7d 61% 2d4h · ctx 182k/300k · sample 4.2 high, was low · $2.50 list est.',
      '5h 42% 3h00m · 7d 61% 2d4h · ctx 182k/300k · sample 4.2 high, new · $2.50 list est.',
      '5h 42% · 7d 61% · ctx 182k/300k · sample 4.2 high, new · $2.50 list est.',
      '5h 42% · 7d 61% · ctx 182k/300k · sample 4.2 high, new',
      '7d 61% · ctx 182k/300k · sample 4.2 high, new',
      '7d 61% · ctx 182k/300k',
      'ctx 182k/300k',
    ]
    const figures = { reading: FULL, sent: sentAs(HIGH, { ...HIGH, effort: 'low' }) }
    expect(line(figures, 1000)).toBe(steps[0])
    steps.forEach((text, index) => {
      // Each fits exactly, and one column less gives the next.
      expect(line(figures, text.length)).toBe(text)
      expect(line(figures, text.length - 1)).toBe(steps[index + 1] ?? text)
    })
  })

  test('the pace words go after the cost and before the less used window', () => {
    const planWindows = [
      { kind: 'five_hour', percentUsed: 93, resetsAt: at(HOUR) },
      { kind: 'seven_day', percentUsed: 89, resetsAt: at(52 * HOUR) },
    ]
    const steps = [
      '5h 93% fast 1h00m · 7d 89% fast 2d4h · ctx 182k/300k · sample 4.2 high · $2.50 list est.',
      '5h 93% fast · 7d 89% fast · ctx 182k/300k · sample 4.2 high · $2.50 list est.',
      '5h 93% fast · 7d 89% fast · ctx 182k/300k · sample 4.2 high',
      '5h 93% · 7d 89% · ctx 182k/300k · sample 4.2 high',
      '5h 93% · ctx 182k/300k · sample 4.2 high',
      '5h 93% · ctx 182k/300k',
      'ctx 182k/300k',
    ]
    const figures = { reading: { ...FULL, planWindows }, sent: sentAs(HIGH) }
    steps.forEach((text, index) => {
      expect(line(figures, text.length)).toBe(text)
      expect(line(figures, text.length - 1)).toBe(steps[index + 1] ?? text)
    })
  })

  test('of two windows used alike one is kept', () => {
    const planWindows = [
      { kind: 'five_hour', percentUsed: 50, resetsAt: null },
      { kind: 'seven_day', percentUsed: 50, resetsAt: null },
    ]
    expect(line({ reading: { ...FULL, planWindows }, sent: null }, 30)).toBe('5h 50% · ctx 182k/300k')
  })

  test('with no context figure a plan window stays, however small the room', () => {
    expect(line({ reading: { ...FULL, tokens: null }, sent: sentAs(HIGH) }, 3)).toBe('7d 61%')
  })

  test('a cost by itself is drawn whole or not at all', () => {
    const spent: Reading = { ...reading(null), costUsd: 2.5 }
    const unknown: Reading = { ...spent, hasUnknownPrice: true }
    for (const [figure, text] of [
      [spent, '$2.50 est.'],
      [unknown, '$2.50? est.'],
    ] as const) {
      const figures = { reading: figure, sent: null }
      expect(line(figures, text.length)).toBe(text)
      for (const room of [text.length - 1, 1, 0, -1, -40]) expect(meterSegments(figures, LINES, NOW, room)).toEqual([])
    }
  })

  test('a cost beside the model outlasts it, and then goes whole', () => {
    const figures = { reading: { ...reading(null), costUsd: 2.5 }, sent: sentAs(HIGH) }
    const both = '$2.50 est. · sample 4.2 high'
    const cost = '$2.50 est.'
    expect(line(figures, both.length)).toBe(both)
    expect(line(figures, both.length - 1)).toBe(cost)
    expect(line(figures, cost.length)).toBe(cost)
    for (const room of [cost.length - 1, 0, -1]) expect(meterSegments(figures, LINES, NOW, room)).toEqual([])
  })

  test('in every room, whatever the figures, a cost has its label and its row fits', () => {
    const faults: string[] = []
    let withCost = 0
    for (const planWindows of [[], FULL.planWindows.slice(0, 1), FULL.planWindows]) {
      for (const tokens of [null, 182_000, 312_000, 372_000]) {
        for (const costUsd of [null, 0.004, 2.5, 123.4]) {
          for (const hasUnknownPrice of [false, true]) {
            for (const sent of [null, sentAs(HIGH), sentAs(HIGH, { ...HIGH, effort: 'low' })]) {
              const figures = { reading: { ...FULL, planWindows, tokens, costUsd, hasUnknownPrice }, sent }
              for (let room = 0; room <= 100; room += 1) {
                const text = line(figures, room)
                if (!text.includes('$')) continue
                withCost += 1
                const unlabelled = text.replace(/\$\d+(\.\d\d)?\??( list| list-price)? est\./g, '')
                if (unlabelled.includes('$') || text.length > room) faults.push(`${room}: ${text}`)
              }
            }
          }
        }
      }
    }
    expect(faults).toEqual([])
    expect(withCost > 0).toBe(true)
  })

  test('characters two columns wide count as two', () => {
    expect(['abc', 'é · …', '試験', '한글', 'ｆ', '✅', '🚀'].map(columnsOf)).toEqual([3, 5, 4, 4, 2, 2, 2])
    expect(printedWidth('試験\tab')).toBe(14)
    expect(drawnWidth({ type: 'Box', children: ['試験', { type: 'Button', props: { label: '試' } }] }, 0)).toBe(6)
    const figures = { reading: { ...reading(null), costUsd: 2.5 }, sent: sentAs({ model: '試験', effort: 'high' }) }
    expect(line(figures, 22)).toBe('$2.50 est. · 試験 high')
    expect(line(figures, 21)).toBe('$2.50 est.')
  })

  test('the pace words go before the model does', () => {
    const fast = { ...FULL, planWindows: [{ kind: 'five_hour', percentUsed: 93, resetsAt: at(HOUR) }] }
    const figures = { reading: { ...fast, costUsd: null }, sent: sentAs(HIGH) }
    expect(line(figures, 45)).toBe('5h 93% fast · ctx 182k/300k · sample 4.2 high')
    expect(line(figures, 44)).toBe('5h 93% · ctx 182k/300k · sample 4.2 high')
  })

  test('without plan windows the cost leads and stays until only the context fits', () => {
    const figures = { reading: { ...FULL, planWindows: [] }, sent: sentAs(HIGH) }
    expect(line(figures, 1000)).toBe('$2.50 est. · ctx 182k, handoff at 300k · sample 4.2 high')
    expect(line(figures, 44)).toBe('$2.50 est. · ctx 182k/300k · sample 4.2 high')
    expect(line(figures, 43)).toBe('$2.50 est. · ctx 182k/300k')
    expect(line(figures, 20)).toBe('ctx 182k/300k')
  })

  test('an absent figure draws nothing for its part, and none at all draws nothing', () => {
    expect(line({ reading: null, sent: null }, 100)).toBe('')
    expect(line({ reading: reading(null), sent: null }, 100)).toBe('')
    expect(line({ reading: null, sent: sentAs(HIGH) }, 100)).toBe('sample 4.2 high')
    expect(line({ reading: { ...FULL, tokens: null, costUsd: null }, sent: null }, 30)).toBe('5h 42% 3h00m · 7d 61% 2d4h')
  })

  test('the meter takes three quarters of the row, less what is drawn there already', () => {
    expect([80, 100, 120, 160].map(columns => roomIn(columns, 0))).toEqual([60, 75, 90, 120])
    expect(roomIn(undefined, 0)).toBe(60)
    expect(roomIn(80, 10)).toBe(47)
    expect(widthOf([])).toBe(0)
  })

  test('a drawing is as wide as its words, and a line of output as what it prints', () => {
    const tree = {
      type: 'Box',
      children: [
        { type: 'engine', ref: 1 },
        { type: 'Text', children: ['3 open'] },
        { type: 'Button', props: { label: 'Go' } },
      ],
    }
    expect(drawnWidth(tree, 5)).toBe(13)
    expect(printedWidth('')).toBe(0)
    expect(printedWidth('ab\n\u001b[31mabcd\u001b[0m')).toBe(4)
    expect(printedWidth('\u001b]8;;https://example.com\u0007link\u001b]8;;\u0007')).toBe(4)
  })
})
