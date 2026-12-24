import { describe, expect, test } from 'claude-code/testing'

import { READ_VERBS } from '../hooks/cli'
import { DAY, HOUR, LOCKED, NO_SUCH_VERB, PANE, SURFACES, ask, begin, count, manyAsks, refused, typed, world } from './asks-data'

// The pane counts its ages by the real clock.
const now = Date.now()
const ASKS = [ask(4, 'fence', now - 2 * DAY), ask(9, 'gate', now - 3 * HOUR), ask(12, 'fence', now - HOUR, { title: 'Paint the fence', question: 'And the posts?' })]
const ACTORS = { 4: 'painter', 9: 'mason', 12: 'painter' }
// Only the pane reads here, so that what it asks the ledger can be counted.
const PANE_ONLY = { options: { band: false, refreshSeconds: 60 } }

const idsAsked = (commands: readonly string[][]): string[][] => commands.filter(argv => argv.includes('events')).map(argv => argv.slice(argv.indexOf('events') + 1))

describe('Needs you lists every open ask', () => {
  for (const surface of SURFACES) {
    test(`oldest first, each with its item, who asked and how long it has waited, on ${surface}`, PANE_ONLY, async ($, on) => {
      const it = world(on, { asks: ASKS, actors: ACTORS })
      await begin($, it)
      await typed($, it, 'needs')
      const ui = await $.ui.mount({ ...PANE, surface })
      const rows = (await ui.findAll({ type: 'Button', text: /Paint the/ })).map(one => [one.key, one.text.replace(/\s+/g, ' ').trim()])
      // Two asks on one item are two rows.
      expect(rows).toEqual([
        ['ask-4', '? 2d fence painter Paint the fence'],
        ['ask-9', '? 3h gate mason Paint the gate'],
        ['ask-12', '? 1h fence painter Paint the fence'],
      ])
      expect((await ui.find({ type: 'Text', text: /And the posts\?/ }))?.text).toContain('And the posts?')
      expect((await ui.find({ key: 'asks' }))?.text).toContain('3 · oldest first')
      // The asks take the place of the open decision items; the other blocks stay.
      expect(await ui.find({ key: 'decision-gate' })).toBeUndefined()
      expect(await ui.find({ key: 'blocked-roof' })).toBeDefined()
      expect(await ui.find({ key: 'claimed-barn' })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /No claim has outlived its lease/ })).toBeDefined()

      await ui.press({ key: 'ask-12' })
      expect((await ui.find({ type: 'Text', text: /^Buy paint\.$/ }))?.text).toBe('Buy paint.')
      expect(it.commands.find(argv => argv.includes('card'))?.slice(-2)).toEqual(['--', 'fence'])
      await ui.unmount()
    })

    test(`an older ledger gets a notice and the open decision items, with no refusal on any screen, on ${surface}`, PANE_ONLY, async ($, on) => {
      const it = world(on, { asks: NO_SUCH_VERB })
      await begin($, it)
      await typed($, it, 'needs')
      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.find({ key: 'asks-older' }))?.text).toContain('This ledger does not list open asks')
      expect(await ui.find({ key: 'decision-gate' })).toBeDefined()
      expect(await ui.find({ key: 'asks' })).toBeUndefined()
      expect(await ui.find({ key: 'blocked-roof' })).toBeDefined()
      expect(await ui.find({ key: 'claimed-barn' })).toBeDefined()
      expect(await ui.find({ key: 'refused-notice' })).toBeUndefined()
      expect(count(it, 'events')).toBe(0)
      // A newer ledger in its place: the asks are back, without the notice.
      it.asks = ASKS
      it.actors = ACTORS
      await ui.press({ key: 'refresh' })
      expect(await ui.find({ key: 'asks-older' })).toBeUndefined()
      expect(await ui.find({ key: 'ask-4' })).toBeDefined()
      await ui.unmount()
    })

    test(`any other refusal is a read that failed: what was read stands with its age, on ${surface}`, PANE_ONLY, async ($, on) => {
      const it = world(on, { asks: refused('usage', 'argument --limit: 1000 is out of range') })
      await begin($, it)
      await typed($, it, 'needs')
      const ui = await $.ui.mount({ ...PANE, surface })
      // Never read: not known, which is not none.
      expect((await ui.find({ key: 'asks' }))?.text).toContain('Not known: the open asks could not be read.')
      expect((await ui.find({ key: 'refused-notice' }))?.text).toContain('not shown: the open asks')
      expect(await ui.find({ key: 'asks-older' })).toBeUndefined()
      expect(await ui.find({ key: 'decision-gate' })).toBeUndefined()
      expect(await ui.find({ key: 'blocked-roof' })).toBeDefined()

      it.asks = ASKS
      await ui.press({ key: 'refresh' })
      expect(await ui.find({ key: 'refused-notice' })).toBeUndefined()
      it.asks = LOCKED
      await ui.press({ key: 'refresh' })
      expect((await ui.findAll({ type: 'Button', text: /Paint the/ })).length).toBe(3)
      expect((await ui.find({ key: 'refused-notice' }))?.text).toMatch(/could not read questions: database is locked.*from the read (just now|\d+m ago): the open asks/s)

      it.asks = []
      await ui.press({ key: 'refresh' })
      expect((await ui.find({ key: 'asks' }))?.text).toContain('No ask is open.')
      await ui.unmount()
    })
  }

  test('a cut list says at least how many, that the newest are missing, and turns its pages to the last row', { ...PANE_ONLY, timeoutMs: 60_000 }, async ($, on) => {
    const it = world(on, { asks: manyAsks(1001, now - DAY) })
    await begin($, it)
    await typed($, it, 'needs')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(it.commands.find(argv => argv.includes('questions'))?.slice(-2)).toEqual(['--limit', '1000'])
    expect((await ui.find({ key: 'asks' }))?.text).toContain('at least 1,000 · oldest first')
    expect((await ui.find({ key: 'asks-cut' }))?.text).toContain('The newest asks are missing')
    const seen = new Set<string>()
    const rows = async (): Promise<string[]> => (await ui.findAll({ type: 'Button', text: /Paint the/ })).map(one => one.key ?? '')
    for (let page = 0; page < 200; page += 1) {
      for (const key of await rows()) seen.add(key)
      await ui.press({ key: 'asks-next' })
    }
    expect(seen.size).toBe(1000)
    // At the last page Next stays there, so one press of Prev goes back.
    const last = await rows()
    await ui.press({ key: 'asks-prev' })
    expect((await rows())[0] === last[0]).toBe(false)
    await ui.unmount()
  })

  test('Next at the last page and a list that then grows or shrinks: the page stays, and Prev goes back one', PANE_ONLY, async ($, on) => {
    const it = world(on, { asks: manyAsks(20, now - DAY) })
    await begin($, it)
    await typed($, it, 'needs')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const first = async (): Promise<string | undefined> => (await ui.findAll({ type: 'Button', text: /Paint the/ }))[0]?.key
    // Seven to a page: 1, 8 and 15 lead the three pages.
    for (let press = 0; press < 5; press += 1) await ui.press({ key: 'asks-next' })
    expect(await first()).toBe('ask-15')
    it.asks = manyAsks(60, now - DAY)
    await ui.press({ key: 'refresh' })
    expect(await first()).toBe('ask-15')
    for (let press = 0; press < 5; press += 1) await ui.press({ key: 'asks-next' })
    expect(await first()).toBe('ask-50')
    it.asks = manyAsks(20, now - DAY)
    await ui.press({ key: 'refresh' })
    expect(await first()).toBe('ask-15')
    await ui.press({ key: 'asks-prev' })
    expect(await first()).toBe('ask-8')
    await ui.unmount()
  })

  test('opened from another screen\'s later page, it begins with the oldest', PANE_ONLY, async ($, on) => {
    const it = world(on, { asks: manyAsks(100, now - DAY) })
    await begin($, it)
    await typed($, it, 'needs')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'asks-next' })
    expect(await ui.find({ key: 'ask-1' })).toBeUndefined()
    await typed($, it, 'items')
    await typed($, it, 'needs')
    expect(await ui.find({ key: 'ask-1' })).toBeDefined()
    await ui.unmount()
  })
})

describe('who asked', () => {
  test('is read by event id alone, only while Needs you is open, and once per ask', PANE_ONLY, async ($, on) => {
    const it = world(on, { asks: ASKS, actors: ACTORS })
    await begin($, it)
    await it.clock.advance(3 * 60_000)
    expect(count(it, 'events')).toBe(0)
    await typed($, it, 'items')
    expect([count(it, 'questions'), count(it, 'events')]).toEqual([1, 0])
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'tab-needs' })
    expect(idsAsked(it.commands)).toEqual([['--id', '4', '--id', '9', '--id', '12']])
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'tab-home' })
    await ui.press({ key: 'tab-needs' })
    expect(count(it, 'events')).toBe(1)
    // A new ask: only its own event is asked for.
    it.asks = [...ASKS, ask(15, 'shed', now)]
    it.actors = { ...ACTORS, 15: 'mason' }
    await ui.press({ key: 'refresh' })
    expect(idsAsked(it.commands).slice(1)).toEqual([['--id', '15']])
    expect((await ui.find({ key: 'ask-15' }))?.text).toContain('mason')
    expect((await ui.find({ key: 'ask-4' }))?.text).toContain('painter')
    await ui.unmount()
  })

  test('is not read for a pane that was closed', PANE_ONLY, async ($, on) => {
    const it = world(on, { asks: ASKS, actors: ACTORS })
    let isClosed = false
    on('state.get', { plugin: 'ledger', key: 'view' }, async (_, e, next) => {
      const real = await next(e)
      const kept = real.value?.value as { shape: string; value: Record<string, unknown> } | undefined
      if (!isClosed || kept === undefined) return real
      return { value: { ...real.value, value: { ...kept, value: { ...kept.value, isOpen: false } } } } as never
    })
    await begin($, it)
    await typed($, it, 'needs')
    expect(count(it, 'events')).toBe(1)
    isClosed = true
    it.asks = [...ASKS, ask(15, 'shed', now)]
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    expect(count(it, 'events')).toBe(1)
    await ui.unmount()
  })

  test('that cannot be read is said so, and the asks are listed all the same', PANE_ONLY, async ($, on) => {
    // One id the ledger does not know refuses the whole call.
    const it = world(on, { asks: ASKS, actors: { 4: 'painter', 9: '' } })
    await begin($, it)
    await typed($, it, 'needs')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.findAll({ type: 'Button', text: /not reported/ })).map(one => one.key)).toEqual(['ask-4', 'ask-9', 'ask-12'])
    expect(await ui.find({ key: 'refused-notice' })).toBeUndefined()
    // The next refresh asks again; an event that names nobody still reads as not reported.
    it.actors = { ...it.actors, 12: 'mason' }
    await ui.press({ key: 'refresh' })
    expect((await ui.findAll({ type: 'Button', text: /not reported/ })).map(one => one.key)).toEqual(['ask-9'])
    await ui.unmount()
  })
})

test('with the band and the pane both at work, every command is a read verb of the list', async ($, on) => {
  const it = world(on, { asks: ASKS, actors: ACTORS })
  await begin($, it)
  await typed($, it, 'needs')
  await it.clock.advance(3 * 60_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'ask-4' })
  await ui.unmount()
  expect(it.commands.length).toBeGreaterThan(10)
  for (const argv of it.commands) {
    expect(argv.slice(0, 2)).toEqual(['ledger', '--json'])
    expect((READ_VERBS as readonly string[]).includes(argv[2] ?? '')).toBe(true)
    if (argv[2] === 'events') expect(argv[3]).toBe('--id')
  }
})
