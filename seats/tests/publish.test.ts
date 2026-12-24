import { describe, expect, test } from 'claude-code/testing'

import { parseReading } from '../hooks/reading'
import { AT_REST, DAY, HOUR, MINUTE, NOW, USAGE, become, end, measure, request, start, world } from './world'
import type { World } from './world'

const OWN = 'reading:session-a'
const OTHER = 'reading:session-b'

const own = (at: World) => at.value(OWN) as Record<string, unknown> | undefined
const writes = (at: World) => at.calls.filter(call => call.startsWith('set '))

/** The next interval, and what it set going. */
async function interval(at: World, count = 1): Promise<void> {
  for (let passed = 0; passed < count; passed += 1) await at.clock.advance(MINUTE)
  await at.clock.settle()
}

/** Every call held in a test is given up after five seconds. */
const givenUp = (at: World) => at.clock.advance(5_000)

describe('a write', () => {
  test('puts the whole reading under the session id when the session starts', async ($, on) => {
    const at = world(on)
    await start($, at)
    expect(at.keys()).toEqual([OWN])
    expect(own(at)).toStrictEqual(AT_REST)
    expect(parseReading(OWN, own(at))).toStrictEqual({ ...AT_REST, sessionId: 'session-a' })
    // The interval's; no wait for an answer outlives the answer.
    expect(at.waits()).toBe(1)
  })

  test('leaves out what Claude Code does not report', async ($, on) => {
    const at = world(on)
    at.session.usage = { startedAt: NOW, context: { window: 200_000 }, rateLimits: [] }
    at.session.info = { transcriptPath: '' }
    at.refused.add('session.model')
    await start($, at)
    const { version, folder, window, lastActivityAt, writtenAt } = AT_REST
    expect(own(at)).toStrictEqual({ version, folder, window, lastActivityAt, writtenAt })
  })

  test('drops a figure that is no longer reported', async ($, on) => {
    const at = world(on)
    await start($, at)
    at.session.usage = { ...USAGE, context: { window: 200_000 } }
    await measure($, at)
    expect(own(at)).not.toHaveProperty('tokens')
    expect(own(at)?.costEstimateUsd).toBe(0.75)
  })

  test('does not happen without a folder, and is tried again at the next interval', async ($, on) => {
    const at = world(on)
    at.refused.add('session.root')
    await start($, at)
    expect(at.keys()).toEqual([])
    at.refused.delete('session.root')
    await interval(at)
    expect(own(at)?.folder).toBe('/work/garden')
  })

  test('does not happen for a session id that is not a plain word', async ($, on) => {
    const at = world(on)
    at.session.id = 'a b'
    await start($, at)
    await interval(at)
    expect(at.sent).toEqual([])
  })

  test('that the store refuses is tried again at the next interval, not before', async ($, on) => {
    const at = world(on)
    at.refused.add('store.set')
    await start($, at)
    expect(writes(at)).toHaveLength(1)
    at.refused.delete('store.set')
    await at.clock.advance(MINUTE - 1)
    expect(at.keys()).toEqual([])
    await at.clock.advance(1)
    expect(own(at)).toMatchObject({ state: 'idle', writtenAt: NOW + MINUTE })
  })

  test('that was refused is not taken for written: the same change goes out when it is heard again', async ($, on) => {
    const at = world(on)
    await start($, at)
    at.session.usage = { ...USAGE, cost: { usd: 1.5 } }
    at.refused.add('store.set')
    await measure($, at)
    at.refused.delete('store.set')
    expect(own(at)?.costEstimateUsd).toBe(0.75)
    await measure($, at)
    expect(own(at)?.costEstimateUsd).toBe(1.5)
  })
})

describe('a change', () => {
  test('of state is written at once, with the time of the change', async ($, on) => {
    const at = world(on)
    await start($, at)
    for (const state of ['busy', 'waiting', 'busy', 'idle'] as const) {
      await at.clock.advance(1_000)
      await become($, at, state)
      expect(own(at)).toMatchObject({ state, lastActivityAt: at.clock.now(), writtenAt: at.clock.now() })
    }
    expect(writes(at)).toHaveLength(5)
  })

  test('of the figures is written at once', async ($, on) => {
    const at = world(on)
    await start($, at)
    at.session.model = 'model-b'
    at.session.usage = { ...USAGE, context: { tokens: 90_000, window: 1_000_000 }, cost: { usd: 1.25 } }
    await measure($, at)
    expect(own(at)).toMatchObject({ model: 'model-b', tokens: 90_000, window: 1_000_000, costEstimateUsd: 1.25 })
  })

  test('is all that makes a write between two intervals: an event that changes nothing calls no store', async ($, on) => {
    const at = world(on)
    await start($, at)
    await become($, at, 'busy')
    await request($, at, { effort: 'high' })
    const before = at.calls.length
    for (let turn = 0; turn < 20; turn += 1) {
      await at.clock.advance(1_000)
      await become($, at, 'busy')
      await request($, at, { effort: 'high' })
      await request($, at, { effort: 'low', agentId: 'agent-1' })
      await measure($, at)
    }
    expect(at.calls.slice(before)).toEqual([])
    // What the events did move goes out with the interval.
    await at.clock.set(NOW + MINUTE)
    expect(own(at)).toMatchObject({ writtenAt: NOW + MINUTE, lastActivityAt: NOW + 20_000 })
  })

  test('heard while a write is under way goes out after it, with the figures of then', async ($, on) => {
    const at = world(on)
    await start($, at)
    const gate = at.hold('store.set')
    await become($, at, 'busy')
    expect(gate.isReached()).toBe(true)
    await become($, at, 'waiting')
    await become($, at, 'idle')
    gate.release()
    await at.clock.settle()
    expect(own(at)?.state).toBe('idle')
    expect(writes(at)).toHaveLength(3)
  })

  test('that is none, heard while a write is under way, does not cost the interval its own write', async ($, on) => {
    const at = world(on)
    await start($, at)
    await at.clock.advance(MINUTE - 1_000)
    const gate = at.hold('store.set')
    await become($, at, 'busy')
    expect(gate.isReached()).toBe(true)
    await at.clock.advance(1_000)
    await measure($, at)
    gate.release()
    await at.clock.settle()
    expect(own(at)).toMatchObject({ state: 'busy', lastActivityAt: NOW + MINUTE - 1_000, writtenAt: NOW + MINUTE })
    expect(writes(at)).toHaveLength(3)
  })
})

describe('the effort', () => {
  test('is that of the session\'s last request, written when it changes', async ($, on) => {
    const at = world(on)
    await start($, at)
    expect(own(at)).not.toHaveProperty('effort')
    await request($, at, { effort: 'high' })
    expect(own(at)?.effort).toBe('high')
    await request($, at, { effort: 'low' })
    expect(own(at)?.effort).toBe('low')
    await request($, at)
    expect(own(at)).not.toHaveProperty('effort')
  })

  test('is never a sub-agent\'s', async ($, on) => {
    const at = world(on)
    await start($, at)
    await request($, at, { effort: 'high' })
    await request($, at, { effort: 'low', agentId: 'agent-1' })
    await interval(at)
    expect(own(at)?.effort).toBe('high')
  })

  test('is left out once the model is another than the one it was sent to', async ($, on) => {
    const at = world(on)
    await start($, at)
    await request($, at, { effort: 'high' })
    at.session.model = 'model-b'
    await interval(at)
    expect(own(at)).toMatchObject({ model: 'model-b' })
    expect(own(at)).not.toHaveProperty('effort')
    await request($, at, { effort: 'high' })
    expect(own(at)).toMatchObject({ model: 'model-b', effort: 'high' })
  })
})

describe('the time of the last activity', () => {
  test('stands still while a busy session does nothing, however often the interval writes', async ($, on) => {
    const at = world(on)
    await start($, at)
    await at.clock.advance(1_000)
    await become($, at, 'busy')
    await interval(at, 50)
    expect(own(at)).toMatchObject({ state: 'busy', lastActivityAt: NOW + 1_000, writtenAt: NOW + 50 * MINUTE })
    expect(writes(at)).toHaveLength(52)
  })

  test('does not move with a measurement', async ($, on) => {
    const at = world(on)
    await start($, at)
    await at.clock.advance(1_000)
    at.session.usage = { ...USAGE, cost: { usd: 2 } }
    await measure($, at)
    expect(own(at)).toMatchObject({ lastActivityAt: NOW, writtenAt: NOW + 1_000 })
  })

  test('moves with a request as it goes out and as its response is in', async ($, on) => {
    const at = world(on)
    await start($, at)
    await at.clock.advance(1_000)
    const step = $.turn.step({ turnId: 'turn', index: 0, model: 'model-a', messageCount: 1 })
    await step.next()
    await interval(at)
    expect(own(at)?.lastActivityAt).toBe(NOW + 1_000)
    for await (const _piece of step) {
      // Read to the end.
    }
    const answeredAt = at.clock.now()
    await interval(at)
    expect(own(at)?.lastActivityAt).toBe(answeredAt)
  })

  test('moves with a sub-agent\'s requests, which never change the state', async ($, on) => {
    const at = world(on)
    await start($, at)
    for (const state of ['busy', 'waiting', 'idle'] as const) {
      await become($, at, state)
      await at.clock.advance(10_000)
      await request($, at, { effort: 'low', agentId: 'agent-1' })
      const heardAt = at.clock.now()
      await interval(at)
      expect(own(at)).toMatchObject({ state, lastActivityAt: heardAt })
    }
  })

  test('is kept over a reload of the mod, and the state raised again then is no activity', async ($, on) => {
    const at = world(on, { [OWN]: { ...AT_REST, state: 'busy', lastActivityAt: NOW - HOUR, writtenAt: NOW - 1_000 } })
    at.session.info = { transcriptPath: '', state: { status: 'busy' } }
    await start($, at)
    await become($, at, 'busy')
    expect(own(at)).toMatchObject({ state: 'busy', lastActivityAt: NOW - HOUR, writtenAt: NOW })
    // Known from then on, also when another session has removed the entry.
    at.drop(OWN)
    await interval(at)
    expect(own(at)).toMatchObject({ lastActivityAt: NOW - HOUR, writtenAt: NOW + MINUTE })
  })

  test('is kept when the state raised after a reload is heard before it could be read', async ($, on) => {
    const at = world(on, { [OWN]: { ...AT_REST, state: 'busy', lastActivityAt: NOW - HOUR, writtenAt: NOW - 1_000 } })
    const gate = at.hold('session.info')
    await start($, at)
    await become($, at, 'busy')
    gate.release()
    await at.clock.settle()
    // What was read last is older than what was heard: the state heard stands.
    expect(own(at)).toMatchObject({ state: 'busy', lastActivityAt: NOW - HOUR })
  })

  test('is never later than the write, also when the clock was set back', async ($, on) => {
    const at = world(on, { [OWN]: { ...AT_REST, lastActivityAt: NOW + HOUR, writtenAt: NOW + HOUR } })
    await start($, at)
    expect(own(at)).toStrictEqual(AT_REST)
  })

  test('is not taken from an entry that does not parse', async ($, on) => {
    const at = world(on, { [OWN]: { ...AT_REST, version: 2, lastActivityAt: NOW - HOUR, writtenAt: NOW - 1_000 } })
    await start($, at)
    expect(own(at)).toStrictEqual(AT_REST)
  })
})

describe('the steady interval', () => {
  test('writes an unchanged session once a minute', async ($, on) => {
    const at = world(on)
    await start($, at)
    await interval(at)
    expect(own(at)).toStrictEqual({ ...AT_REST, writtenAt: NOW + MINUTE })
    await interval(at, 4)
    expect(writes(at)).toHaveLength(6)
  })

  test('is one, also when the session starts for the mod a second time', async ($, on) => {
    const at = world(on)
    await start($, at)
    await start($, at)
    const before = { writes: writes(at).length, periods: at.periods() }
    await interval(at, 5)
    expect(writes(at).length - before.writes).toBe(5)
    expect(at.periods() - before.periods).toBe(5)
  })

  test('brings back an entry that another session removed', async ($, on) => {
    const at = world(on)
    await start($, at)
    at.drop(OWN)
    await interval(at)
    expect(own(at)).toStrictEqual({ ...AT_REST, writtenAt: NOW + MINUTE })
  })
})

describe('a call that never settles', () => {
  test('to write holds back no later write, and does not replace it when it comes through late', async ($, on) => {
    const at = world(on)
    await start($, at)
    const gate = at.hold('store.set')
    await become($, at, 'busy')
    expect(gate.isReached()).toBe(true)
    await become($, at, 'waiting')
    await givenUp(at)
    expect(own(at)?.state).toBe('waiting')
    gate.release()
    await at.clock.settle()
    expect(own(at)?.state).toBe('waiting')
    await interval(at)
    expect(own(at)).toMatchObject({ state: 'waiting', writtenAt: NOW + MINUTE })
  })

  test('to write the first reading does not replace a later one either', async ($, on) => {
    const at = world(on)
    const gate = at.hold('store.set')
    await start($, at)
    await become($, at, 'busy')
    await givenUp(at)
    expect(own(at)?.state).toBe('busy')
    gate.release()
    await at.clock.settle()
    expect(own(at)?.state).toBe('busy')
  })

  for (const call of [
    'store.get',
    'session.id',
    'session.root',
    'session.usage',
    'session.model',
    'session.info',
    'store.keys',
  ] as const) {
    test(`to ${call} holds back no later write`, async ($, on) => {
      const at = world(on)
      // The look at the other readings asks for the session's id first, the write after it.
      if (call === 'session.id') at.hold(call)
      const gate = at.hold(call)
      await start($, at)
      expect(gate.isReached()).toBe(true)
      await become($, at, 'busy')
      await givenUp(at)
      expect(own(at)?.state).toBe('busy')
      await become($, at, 'waiting')
      expect(own(at)?.state).toBe('waiting')
    })
  }

  test('to session.info holds back the first reading for five seconds, and it goes out without the state', async ($, on) => {
    const at = world(on)
    const gate = at.hold('session.info')
    await start($, at)
    expect(gate.isReached()).toBe(true)
    await at.clock.advance(4_999)
    expect(at.keys()).toEqual([])
    await at.clock.advance(1)
    const { state: _state, ...rest } = AT_REST
    expect(own(at)).toStrictEqual({ ...rest, lastActivityAt: NOW + 5_000, writtenAt: NOW + 5_000 })
  })

  for (const call of ['session.id', 'store.get', 'store.set'] as const) {
    test(`to ${call} holds up no start, no request, no measurement and no change of state`, async ($, on) => {
      const at = world(on)
      const gate = at.hold(call)
      // The session's id is asked for twice at the start: by the write, and by the look at the other readings.
      at.hold(call)
      // Each of these is awaited with the clock standing still.
      await start($, at)
      expect(gate.isReached()).toBe(true)
      await request($, at, { effort: 'high' })
      await measure($, at)
      await become($, at, 'busy')
      expect(at.keys()).toEqual([])
    })
  }

  test('to remove holds the session\'s end for half a second at most', async ($, on) => {
    const at = world(on)
    await start($, at)
    const gate = at.hold('store.delete')
    let isOver = false
    const ending = $.session
      .end({ reason: 'other', sessionId: 'session-a', resume: { id: 'session-a' } })
      .then(() => (isOver = true))
    await at.clock.settle()
    expect(gate.isReached()).toBe(true)
    expect(isOver).toBe(false)
    await at.clock.advance(500)
    await ending
    expect(isOver).toBe(true)
  })
})

describe('the end', () => {
  for (const reason of ['prompt_input_exit', 'logout', 'other', 'unload'] as const) {
    test(`by ${reason} removes this session's reading and no other, and nothing is written after`, async ($, on) => {
      const others = { [OTHER]: { ...AT_REST, folder: '/work/shed' }, setting: 'kept' }
      const at = world(on, others)
      await start($, at)
      expect(own(at)).toBeDefined()
      await end($, at, reason)
      expect(at.keys()).toEqual([OTHER, 'setting'])
      expect(at.waits()).toBe(0)
      expect(at.value(OTHER)).toEqual(others[OTHER])
      const before = { calls: at.calls.length, periods: at.periods() }
      await become($, at, 'busy')
      await measure($, at)
      await request($, at, { effort: 'high' })
      await interval(at, 10)
      expect(at.calls.slice(before.calls)).toEqual([])
      expect(at.periods()).toBe(before.periods)
      expect(at.waits()).toBe(0)
    })
  }

  test('is waited for: the reading is gone when the session has ended', async ($, on) => {
    const at = world(on)
    await start($, at)
    const gate = at.hold('store.delete')
    let keysAtEnd: string[] | null = null
    const ending = $.session
      .end({ reason: 'other', sessionId: 'session-a', resume: { id: 'session-a' } })
      .then(() => (keysAtEnd = at.keys()))
    await at.clock.settle()
    expect(gate.isReached()).toBe(true)
    expect(keysAtEnd).toBeNull()
    // The clock stands still: the end goes on because the removal is through.
    gate.release()
    await ending
    expect(keysAtEnd).toEqual([])
  })

  test('that the store refuses still ends the session', async ($, on) => {
    const at = world(on)
    await start($, at)
    at.refused.add('store.delete')
    await expect(
      $.session.end({ reason: 'other', sessionId: 'session-a', resume: { id: 'session-a' } }),
    ).resolves.toEqual({ sessionId: 'session-a' })
  })

  for (const call of ['session.usage', 'store.get'] as const) {
    test(`stops a write that is still at ${call}`, async ($, on) => {
      const at = world(on)
      await start($, at)
      const gate = at.hold(call)
      await become($, at, 'busy')
      expect(gate.isReached()).toBe(true)
      const before = at.sent.length
      await end($, at, 'other')
      gate.release()
      await at.clock.settle()
      expect(at.keys()).toEqual([])
      expect(at.sent).toHaveLength(before)
    })
  }

  test('also removes a first write that comes through after the removal', async ($, on) => {
    const at = world(on)
    const gate = at.hold('store.set')
    await start($, at)
    expect(gate.isReached()).toBe(true)
    let isOver = false
    const ending = $.session
      .end({ reason: 'other', sessionId: 'session-a', resume: { id: 'session-a' } })
      .then(() => (isOver = true))
    await at.clock.settle()
    expect(isOver).toBe(false)
    gate.release()
    await ending
    expect(writes(at)).toHaveLength(1)
    expect(at.keys()).toEqual([])
  })
})

describe('after /clear or a resume in the same window', () => {
  for (const reason of ['clear', 'resume'] as const) {
    test(`(${reason}) the ended session's reading goes and the new session's comes`, async ($, on) => {
      const at = world(on)
      await start($, at)
      await request($, at, { effort: 'high' })
      await end($, at, reason)
      expect(at.keys()).toEqual([])
      at.session.id = 'session-c'
      at.session.usage = { startedAt: NOW, context: { window: 200_000 }, rateLimits: [] }
      await interval(at)
      expect(at.keys()).toEqual(['reading:session-c'])
      const { tokens: _tokens, costEstimateUsd: _cost, ...rest } = AT_REST
      // Its activity counts from its own beginning, and the effort waits for its first request.
      expect(at.value('reading:session-c')).toStrictEqual({
        ...rest,
        lastActivityAt: NOW + MINUTE,
        writtenAt: NOW + MINUTE,
      })
      const before = writes(at).length
      await interval(at, 3)
      expect(writes(at).length - before).toBe(3)
    })
  }

  test('nothing is written under the ended id while Claude Code still answers it', async ($, on) => {
    const at = world(on)
    await start($, at)
    await end($, at, 'clear')
    await become($, at, 'busy')
    await measure($, at)
    await interval(at)
    expect(at.keys()).toEqual([])
    at.session.id = 'session-c'
    await measure($, at)
    expect(at.keys()).toEqual(['reading:session-c'])
  })

  test('the first session resumed again publishes again', async ($, on) => {
    const at = world(on)
    await start($, at)
    await end($, at, 'resume')
    at.session.id = 'session-c'
    await interval(at)
    await end($, at, 'resume', 'session-c')
    at.session.id = 'session-a'
    await measure($, at)
    expect(at.keys()).toEqual([OWN])
  })

  test('the same id bound again publishes with its next request, or two intervals on', async ($, on) => {
    const at = world(on)
    await start($, at)
    await end($, at, 'resume')
    await request($, at)
    expect(at.keys()).toEqual([OWN])
    await end($, at, 'resume')
    await interval(at)
    expect(at.keys()).toEqual([])
    await interval(at)
    expect(at.keys()).toEqual([OWN])
  })

  test('the same id bound again publishes with its next request also when the model is never answered', async ($, on) => {
    const at = world(on)
    await start($, at)
    await end($, at, 'resume')
    const gate = at.hold('session.model')
    await request($, at)
    expect(gate.isReached()).toBe(true)
    expect(at.keys()).toEqual([])
    await givenUp(at)
    expect(at.keys()).toEqual([OWN])
  })

  test('a request of the ended session does not bring its reading back', async ($, on) => {
    const at = world(on)
    await start($, at)
    const gate = at.hold('session.model')
    await request($, at, { effort: 'high' })
    expect(gate.isReached()).toBe(true)
    await end($, at, 'clear')
    gate.release()
    await at.clock.settle()
    await measure($, at)
    expect(at.keys()).toEqual([])
  })

  test('a write under way at the end is not taken for one of the session resumed', async ($, on) => {
    const at = world(on)
    const gate = at.hold('store.set')
    await start($, at)
    const ending = end($, at, 'resume')
    await at.clock.settle()
    gate.release()
    await ending
    expect(at.keys()).toEqual([])
    // The same figures, but none of them stands in the store.
    await request($, at)
    expect(own(at)).toStrictEqual(AT_REST)
  })

  test('the removal of a late write spares what the session resumed has written since', async ($, on) => {
    const at = world(on)
    const late = at.hold('store.set')
    await start($, at)
    const ending = end($, at, 'resume')
    await at.clock.settle()
    const removal = at.hold('store.delete')
    late.release()
    await at.clock.settle()
    expect(removal.isReached()).toBe(true)
    await at.clock.advance(500)
    await ending
    await request($, at, { effort: 'high' })
    expect(own(at)?.effort).toBe('high')
    removal.release()
    await at.clock.settle()
    expect(own(at)?.effort).toBe('high')
  })

  test('a write of the ended session that comes through late is removed, and the new one\'s stays', async ($, on) => {
    const at = world(on)
    const gate = at.hold('store.set')
    await start($, at)
    const ending = end($, at, 'clear')
    await at.clock.advance(500)
    await ending
    at.session.id = 'session-c'
    await givenUp(at)
    await measure($, at)
    gate.release()
    await at.clock.settle()
    expect(at.keys()).toEqual(['reading:session-c'])
  })
})

describe('a reading left behind', () => {
  const written = (ago: number, more: object = {}) => ({
    ...AT_REST,
    lastActivityAt: NOW - ago,
    writtenAt: NOW - ago,
    ...more,
  })

  test('by a session that died goes once a day has passed since its write, and not before', async ($, on) => {
    const at = world(on, {
      'reading:dead': written(DAY + 1),
      'reading:dying': written(DAY),
      'reading:live': written(MINUTE),
      // Long idle, but still writing.
      'reading:quiet': { ...written(MINUTE), lastActivityAt: NOW - 9 * DAY },
    })
    await start($, at)
    expect(at.keys()).toEqual(['reading:dying', 'reading:live', 'reading:quiet', OWN])
  })

  test('by a newer version of the mod keeps its full day', async ($, on) => {
    const newer = { version: 2, place: '/work/shed', writtenAt: NOW - DAY }
    const at = world(on, { 'reading:newer': newer, 'reading:newer-dead': { ...newer, writtenAt: NOW - DAY - 1 } })
    await start($, at)
    expect(at.keys()).toEqual(['reading:newer', OWN])
    expect(at.value('reading:newer')).toEqual(newer)
  })

  test('without a readable time of writing stays, as does any other key', async ($, on) => {
    const entries = {
      'reading:odd': { version: 1 },
      'reading:text': 'busy',
      'reading:dated': { ...written(0), writtenAt: '2020-01-01T00:00:00.000Z' },
      'layout': written(9 * DAY),
    }
    const at = world(on, entries)
    await start($, at)
    expect(at.keys()).toEqual([...Object.keys(entries), OWN])
    expect(at.calls.filter(call => call.startsWith('delete'))).toEqual([])
  })

  test('stays when its session wrote again between the look at its age and the removal', async ($, on) => {
    const at = world(on, { 'reading:back': written(2 * DAY) })
    at.afterRead('reading:back', () => at.put('reading:back', written(0)))
    await start($, at)
    expect(at.calls).toContain('delete reading:back')
    expect(at.value('reading:back')).toEqual(written(0))
  })

  test('goes also when the look at another one fails or never settles', async ($, on) => {
    const at = world(on, { 'reading:stuck': written(2 * DAY), 'reading:dead': written(2 * DAY) })
    at.hold('store.get', 'reading:stuck')
    await start($, at)
    await givenUp(at)
    expect(at.keys()).toEqual(['reading:stuck', OWN])
  })

  test('goes also when the removal of another one never settles', async ($, on) => {
    const at = world(on, { 'reading:stuck': written(2 * DAY), 'reading:dead': written(2 * DAY) })
    const gate = at.hold('store.delete', 'reading:stuck')
    await start($, at)
    expect(gate.isReached()).toBe(true)
    expect(at.keys()).toEqual(['reading:stuck', 'reading:dead', OWN])
    await givenUp(at)
    expect(at.keys()).toEqual(['reading:stuck', OWN])
  })

  for (const call of ['session.id', 'store.keys'] as const) {
    test(`stays until the next start when ${call} is answered only after the look was given up`, async ($, on) => {
      const at = world(on, { 'reading:dead': written(2 * DAY) })
      const gate = at.hold(call)
      await start($, at)
      expect(gate.isReached()).toBe(true)
      await givenUp(at)
      gate.release()
      await at.clock.settle()
      expect(at.keys()).toEqual(['reading:dead', OWN])
      await start($, at)
      expect(at.keys()).toEqual([OWN])
    })
  }

  test('by this very session is written over, not removed', async ($, on) => {
    const at = world(on, { [OWN]: written(2 * DAY) })
    await start($, at)
    expect(at.calls).not.toContain(`delete ${OWN}`)
    expect(own(at)).toMatchObject({ writtenAt: NOW, lastActivityAt: NOW - 2 * DAY })
  })
})

describe('nothing from the conversation', () => {
  const SECRET = 'SAID-IN-CONFIDENCE'

  /** Every word sent to the store or standing in it, keys included. */
  const words = (at: World) => JSON.stringify([at.sent, at.calls, at.keys(), at.keys().map(at.value)])

  test('reaches the store from any field of any event, or of any answer the mod asks for', async ($, on) => {
    const at = world(on)
    const spread = { text: SECRET, prompt: SECRET, answer: SECRET, input: { file_path: SECRET }, [SECRET]: SECRET }
    at.session.usage = {
      ...USAGE,
      ...spread,
      context: { ...USAGE.context, ...spread, breakdown: { memoryFiles: [{ path: SECRET, type: SECRET, tokens: 1 }] } },
      rateLimits: [{ kind: SECRET, percentUsed: 1 }],
      cost: { usd: 0.75, ...spread },
      promptCache: { isWarm: true, ...spread },
    }
    at.session.info = { ...spread, transcriptPath: SECRET, promptId: SECRET, agentType: SECRET, state: { status: 'idle', waitingFor: SECRET } }
    await start($, at)
    await $.session.state({ status: 'busy', ...spread } as never)
    await $.session.state({ status: 'waiting', waitingFor: SECRET, ...spread } as never)
    await at.clock.settle()
    for await (const _piece of $.turn.step({ turnId: SECRET, index: 0, model: SECRET, effort: 'high', messageCount: 1, ...spread } as never)) {
      // The answer and its tool call hold the words too.
    }
    for await (const _piece of $.turn.step({ turnId: SECRET, index: 1, model: SECRET, messageCount: 2, agentId: SECRET } as never)) {
      // A sub-agent's as well.
    }
    await $.session.measure({ ...(at.session.usage as object), changed: ['cost'] } as never)
    await interval(at)
    expect(own(at)).toStrictEqual({ ...AT_REST, state: 'waiting', effort: 'high', writtenAt: NOW + MINUTE })
    expect(words(at)).not.toContain(SECRET)
    await $.session.end({ reason: 'clear', sessionId: 'session-a', resume: { id: SECRET }, ...spread } as never)
    at.session.id = 'session-c'
    await interval(at)
    expect(at.keys()).toEqual(['reading:session-c'])
    expect(words(at)).not.toContain(SECRET)
  })

  test('stands in for a figure that is missing or not of its kind', async ($, on) => {
    const at = world(on)
    at.session.usage = { startedAt: SECRET, context: { tokens: SECRET, window: SECRET, note: SECRET }, rateLimits: [], cost: { usd: SECRET } }
    at.session.info = { transcriptPath: SECRET, state: { status: SECRET } }
    at.refused.add('session.model')
    await start($, at)
    const least = { version: 1, folder: '/work/garden', lastActivityAt: NOW, writtenAt: NOW }
    expect(own(at)).toStrictEqual(least)
    await $.session.state({ status: SECRET } as never).catch(() => {})
    for await (const _piece of $.turn.step({ turnId: SECRET, index: 0, model: SECRET, effort: SECRET, messageCount: 1 } as never)) {
      // As above.
    }
    await $.session.measure({ context: { window: SECRET }, rateLimits: [], note: SECRET, changed: ['context'] } as never)
    at.session.usage = { startedAt: NOW, note: SECRET, context: { note: SECRET }, rateLimits: [] }
    await interval(at)
    expect(own(at)).toStrictEqual({ ...least, writtenAt: NOW + MINUTE })
    expect(words(at)).not.toContain(SECRET)
  })
})

describe('with publishing off', () => {
  const OFF = { options: { publish: false } }

  test('nothing is written or timed, and only this session\'s reading is removed', OFF, async ($, on) => {
    const at = world(on, { [OWN]: AT_REST, [OTHER]: { ...AT_REST, writtenAt: NOW - 9 * DAY, lastActivityAt: NOW - 9 * DAY } })
    await start($, at)
    expect(at.keys()).toEqual([OTHER])
    await become($, at, 'busy')
    await request($, at, { effort: 'high' })
    await measure($, at)
    await interval(at, 5)
    await end($, at, 'clear')
    expect(at.calls).toEqual([`delete ${OWN}`])
    expect(at.periods()).toBe(0)
  })

  test('a removal that fails is tried again each interval until it is through', OFF, async ($, on) => {
    const at = world(on, { [OWN]: AT_REST })
    at.refused.add('store.delete')
    await start($, at)
    expect(at.waits()).toBe(1)
    // The session that follows in the same window has no reading to remove.
    at.session.id = 'session-c'
    await interval(at, 2)
    expect(at.keys()).toEqual([OWN])
    at.refused.delete('store.delete')
    await interval(at)
    expect(at.keys()).toEqual([])
    const before = at.calls.length
    await interval(at, 5)
    expect(at.calls).toHaveLength(before)
  })

  for (const call of ['session.id', 'store.delete'] as const) {
    test(`a removal that never settles at ${call} does not hold up the session's start, and is tried again`, OFF, async ($, on) => {
      const at = world(on, { [OWN]: AT_REST })
      const gate = at.hold(call)
      // Awaited with the clock standing still; given up after five seconds, tried again a minute later.
      await start($, at)
      expect(gate.isReached()).toBe(true)
      expect(at.keys()).toEqual([OWN])
      await interval(at, 2)
      expect(at.keys()).toEqual([])
    })
  }
})
