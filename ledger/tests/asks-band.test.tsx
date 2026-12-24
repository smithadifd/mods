import type { RenderElement } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'

import { ASK_MS } from '../hooks/asks'
import { BAND, DAY, HOUR, KEY, LOCKED, MINUTE, NOW, NO_SUCH_VERB, PANE, SURFACES, ask, band, begin, count, entry, manyAsks, put, refused, typed, words, world } from './asks-data'

describe('the band above the prompt', () => {
  for (const surface of SURFACES) {
    test(`shows how many asks are open and how long the oldest has waited, and nothing at zero, on ${surface}`, async ($, on) => {
      const it = world(on)
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await begin($, it)
      expect(count(it, 'questions')).toBe(1)
      expect(words(await ui.drawn())).toBe('<engine>')

      it.asks = [ask(4, 'fence', NOW - 2 * DAY)]
      await it.clock.advance(ASK_MS)
      expect(words(await ui.drawn())).toContain('? 1 open ask, waiting 2d')
      it.asks = [ask(4, 'fence', NOW - 2 * DAY), ask(9, 'gate', NOW - HOUR), ask(12, 'gate', NOW - HOUR)]
      await it.clock.advance(ASK_MS)
      expect(words(await ui.drawn())).toContain('? 3 open asks, the oldest waiting 2d')

      // The ledger's word for none open clears it.
      it.asks = []
      await it.clock.advance(ASK_MS)
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    })

    test(`its button opens Needs you, not the screen the pane was on, on ${surface}`, async ($, on) => {
      const it = world(on, { asks: [ask(4, 'fence', NOW - DAY)] })
      await begin($, it)
      await typed($, it, 'items')
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(it.opened).toBe(1)
      await ui.press({ key: 'asks-open' })
      expect(it.opened).toBe(2)
      const pane = await $.ui.mount({ ...PANE, surface })
      expect((await pane.find({ key: 'tab-needs' }))?.props.variant).toBe('primary')
      expect((await pane.find({ key: 'ask-4' }))?.text).toContain('Paint the fence')
      await pane.unmount()
      await ui.unmount()
    })

    test(`Hide puts it away until a new ask arrives, on ${surface}`, async ($, on) => {
      const it = world(on, { asks: [ask(4, 'fence', NOW - DAY), ask(5, 'gate', NOW - DAY)] })
      await begin($, it)
      const ui = await $.ui.mount({ ...BAND, surface })
      await ui.press({ key: 'asks-hide' })
      expect(words(await ui.drawn())).toBe('<engine>')
      await it.clock.advance(3 * ASK_MS)
      expect(words(await ui.drawn())).toBe('<engine>')
      // One answered is not a new one.
      it.asks = [ask(5, 'gate', NOW - DAY)]
      await it.clock.advance(ASK_MS)
      expect(words(await ui.drawn())).toBe('<engine>')
      it.asks = [ask(5, 'gate', NOW - DAY), ask(6, 'shed', NOW + 4 * ASK_MS)]
      await it.clock.advance(ASK_MS)
      expect(words(await ui.drawn())).toContain('2 open asks')
      await ui.unmount()
    })

    test(`stands with what is drawn there already, and gives way to a survey, on ${surface}`, async ($, on) => {
      const it = world(on, { asks: [ask(4, 'fence', NOW - DAY)] })
      on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
        const { Text } = $.ui.resolve(e)
        return (<Text>another band</Text>) as RenderElement
      })
      await begin($, it)
      const ui = await $.ui.mount({ ...BAND, surface })
      // Its own row holds what is drawn beneath it, and the other mod's row stands beside it.
      expect(words(await ui.drawn())).toContain('<engine>? 1 open ask, waiting 1d')
      expect(words(await ui.drawn())).toContain('another band')
      await ui.unmount()
      const survey = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, hasSurvey: true } })
      expect(words(await survey.drawn())).toContain('another band')
      expect(words(await survey.drawn())).not.toContain('open ask')
      await survey.unmount()
    })

    test(`a failed read leaves the last result with its age; before a first good one nothing is drawn, on ${surface}`, async ($, on) => {
      const it = world(on, { asks: LOCKED })
      await begin($, it)
      expect(count(it, 'questions')).toBe(1)
      expect(await band($, surface)).toBeUndefined()

      it.asks = [ask(4, 'fence', NOW - DAY)]
      await it.clock.advance(2 * ASK_MS)
      expect(await band($, surface)).toBe('? 1 open ask, waiting 1d')
      it.asks = LOCKED
      await it.clock.advance(ASK_MS)
      expect(await band($, surface)).toBe('? 1 open ask, waiting 1d')
      await it.clock.advance(9 * ASK_MS)
      expect(await band($, surface)).toMatch(/^\? 1 open ask, waiting 1d · read (9|10|11)m ago$/)
      // Nor is an answer in another shape taken for none open.
      it.asks = { ...LOCKED, stdout: JSON.stringify({ ok: true, data: { items: [] } }) }
      await it.clock.advance(3 * ASK_MS)
      expect(await band($, surface)).toContain('1 open ask')
    })

    test(`a cut list says at least how many, on ${surface}`, async ($, on) => {
      const it = world(on, { asks: manyAsks(1001, NOW - DAY) })
      await begin($, it)
      expect(it.commands.find(argv => argv.includes('questions'))?.slice(-2)).toEqual(['--limit', '1000'])
      expect(await band($, surface)).toBe('? at least 1,000 open asks, the oldest waiting 1d')
    })
  }

  test('a hide pressed after a newer ask came in does not put that one away', async ($, on) => {
    const it = world(on, { asks: [ask(4, 'fence', NOW - DAY)] })
    let isNew = false
    // The new ask lands between the press and the write.
    on('state.get', { plugin: 'ledger', key: 'asks' }, async (_, e, next) => {
      const real = await next(e)
      if (!isNew || real.value === undefined) return real
      const kept = real.value.value as { shape: string; value: { seen: number } } | undefined
      if (kept === undefined) return real
      return { value: { ...real.value, value: { ...kept, value: { ...kept.value, seen: 9 } } } } as never
    })
    await begin($, it)
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await ui.find({ key: 'asks-hide' })).toBeDefined()
    isNew = true
    await ui.press({ key: 'asks-hide' })
    expect(await ui.find({ key: 'asks-hide' })).toBeDefined()
    await ui.unmount()
  })

  test('the pane that finds no room is said to wait', async ($, on) => {
    const it = world(on, { asks: [ask(4, 'fence', NOW - DAY)], isPlaced: false })
    await begin($, it)
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    await ui.press({ key: 'asks-open' })
    expect(it.toasts).toEqual(['Ledger pane is waiting: no room'])
    await ui.unmount()
  })

  test('works with no pane open and with the pane\'s own refresh turned off', { options: { refreshSeconds: 0 } }, async ($, on) => {
    const it = world(on, { asks: [ask(4, 'fence', NOW - DAY)] })
    await begin($, it)
    expect(await band($)).toContain('1 open ask')
    await it.clock.advance(3 * ASK_MS)
    expect(count(it, 'questions')).toBe(4)
    expect(count(it, 'query')).toBe(0)
  })

  test('an older ledger, which has no list of asks, draws nothing and says nothing', async ($, on) => {
    const it = world(on, { asks: NO_SUCH_VERB })
    await begin($, it)
    await it.clock.advance(3 * ASK_MS)
    expect(await band($)).toBeUndefined()
    expect(it.toasts).toEqual([])
  })

  test('a ledger that has no database yet draws nothing, and is not asked for its asks', async ($, on) => {
    const it = world(on, { asks: [ask(4, 'fence', NOW)], reply: verb => (verb === 'doctor' ? refused('missing_db', 'database does not exist: /made-up/ledger.db') : undefined) })
    await begin($, it)
    await it.clock.advance(ASK_MS)
    expect(await band($)).toBeUndefined()
    expect(count(it, 'questions')).toBe(0)
    expect(it.calls).toEqual([])
  })
})

describe('the option turns it off', () => {
  test('nothing is read, drawn, said or kept in the store', { options: { band: false } }, async ($, on) => {
    const it = world(on, { asks: [ask(4, 'fence', NOW - DAY)] })
    await begin($, it)
    it.asks = [ask(4, 'fence', NOW - DAY), ask(5, 'gate', NOW + 1)]
    await it.clock.advance(5 * ASK_MS)
    expect(it.ran).toEqual([])
    expect(it.calls).toEqual([])
    expect(it.toasts).toEqual([])
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(words(await ui.drawn())).toBe('<engine>')
      await ui.unmount()
    }
  })

  test('the pane still lists the asks', { options: { band: false } }, async ($, on) => {
    const it = world(on, { asks: [ask(4, 'fence', NOW - DAY)] })
    await begin($, it)
    await typed($, it, 'needs')
    const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await pane.find({ key: 'ask-4' })).toBeDefined()
    expect(it.calls).toEqual([])
    await pane.unmount()
  })

  test('turned off while this session was reading: its claim goes, and another session\'s stays', { options: { band: false } }, async ($, on) => {
    const it = world(on)
    const key = await KEY()
    // What the module held before the option changed and it was loaded anew.
    on('state.get', { plugin: 'ledger', key: 'claim' }, async (_, e, next) => {
      const real = await next(e)
      return { value: { value: { key, by: 'mine' }, version: real.value?.version ?? 0 } } as never
    })
    put(it, key, entry(NOW - ASK_MS, [[4, NOW - DAY]], { by: 'mine', until: NOW + 30_000 }))
    await begin($, it)
    expect(it.store.get(key)?.value).toEqual(entry(NOW - ASK_MS, [[4, NOW - DAY]]))
    // With nothing read beside it, the entry goes altogether.
    put(it, key, entry(null, null, { by: 'mine', until: NOW + 30_000 }))
    await begin($, it)
    expect(it.store.size).toBe(0)
    put(it, key, entry(null, null, { by: 'other', until: NOW + 30_000 }))
    await begin($, it)
    expect(it.store.get(key)?.value).toEqual(entry(null, null, { by: 'other', until: NOW + 30_000 }))
    expect(it.ran).toEqual([])
  })
})

describe('the toast', () => {
  test('comes once for a new ask, and never for those open when the session starts', async ($, on) => {
    const old = [ask(4, 'fence', NOW - DAY), ask(5, 'gate', NOW - MINUTE)]
    const it = world(on, { asks: old })
    await begin($, it)
    await it.clock.advance(2 * ASK_MS)
    expect(it.toasts).toEqual([])
    it.asks = [...old, ask(6, 'shed', it.clock.now())]
    await it.clock.advance(ASK_MS)
    expect(it.toasts).toEqual(['A new ask is waiting: /ledger needs'])
    await it.clock.advance(5 * ASK_MS)
    expect(it.toasts.length).toBe(1)
    // Answered, and another asked on the same item: that one is new.
    it.asks = [...old, ask(7, 'shed', it.clock.now())]
    await it.clock.advance(ASK_MS)
    expect(it.toasts.length).toBe(2)
    // The list empties and an old ask comes back with it: not new.
    it.asks = []
    await it.clock.advance(ASK_MS)
    it.asks = old
    await it.clock.advance(ASK_MS)
    expect(it.toasts.length).toBe(2)
  })

  test('is one for several in one reading, with their count', async ($, on) => {
    const it = world(on, { asks: [ask(4, 'fence', NOW - DAY)] })
    await begin($, it)
    it.asks = [ask(4, 'fence', NOW - DAY), ask(5, 'gate', NOW + 1), ask(6, 'gate', NOW + 2), ask(7, 'shed', NOW + 3)]
    await it.clock.advance(ASK_MS)
    expect(it.toasts).toEqual(['3 new asks are waiting: /ledger needs'])
  })

  test('does not come for old asks when the first read failed, and does for one asked since', async ($, on) => {
    const old = [ask(4, 'fence', NOW - DAY), ask(5, 'gate', NOW - 1)]
    const it = world(on, { asks: LOCKED })
    await begin($, it)
    it.asks = old
    await it.clock.advance(2 * ASK_MS)
    expect(await band($)).toContain('2 open asks')
    expect(it.toasts).toEqual([])
  })

  test('comes for an ask made after the session began, when the first read failed', async ($, on) => {
    const it = world(on, { asks: LOCKED })
    await begin($, it)
    it.asks = [ask(4, 'fence', NOW - DAY), ask(5, 'gate', NOW + 1)]
    await it.clock.advance(2 * ASK_MS)
    expect(it.toasts).toEqual(['A new ask is waiting: /ledger needs'])
  })

  test('does not come again after a reload of the mod, which starts it over what it kept', async ($, on) => {
    const it = world(on, { asks: [ask(4, 'fence', NOW - DAY)] })
    await begin($, it)
    it.asks = [ask(4, 'fence', NOW - DAY), ask(5, 'gate', NOW + 1)]
    await it.clock.advance(ASK_MS)
    expect(it.toasts.length).toBe(1)
    await it.clock.advance(ASK_MS)
    await begin($, it)
    await it.clock.advance(ASK_MS)
    expect(it.toasts.length).toBe(1)
    // A hidden band stays hidden over it too.
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    await ui.press({ key: 'asks-hide' })
    await begin($, it)
    expect(await ui.find({ key: 'asks-hide' })).toBeUndefined()
    await ui.unmount()
  })

  test('comes for an ask another session read, once', async ($, on) => {
    const it = world(on)
    const key = await KEY()
    put(it, key, entry(NOW, [[4, NOW - DAY]]))
    await begin($, it)
    for (let minute = 1; minute <= 3; minute += 1) {
      await it.clock.advance(ASK_MS - 1_000)
      put(it, key, entry(it.clock.now(), [[4, NOW - DAY], [5, NOW + 30_000]]))
      await it.clock.advance(1_000)
    }
    expect(it.toasts).toEqual(['A new ask is waiting: /ledger needs'])
    expect(count(it, 'questions')).toBe(0)
  })
})
