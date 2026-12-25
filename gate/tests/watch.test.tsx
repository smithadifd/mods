import { describe, expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { limitIn, parsePause, parseReset, pauseAfter } from '../hooks/limits'
import { optionsFrom } from '../hooks/options'
import { placeIn, placeOf } from '../hooks/read'
import { CLAIM_MS } from '../hooks/shared'
import {
  BAND,
  COMMAND,
  FOOTER,
  HEAD,
  MINE,
  NOW,
  NO_OPTIONS,
  OLD,
  PANE,
  START,
  TURN,
  another,
  asked,
  asks,
  checkJson,
  checksJson,
  engine,
  failed,
  json,
  out,
  pullJson,
  review,
  rollJson,
  row,
  runJson,
  runsJson,
  said,
  sent,
  world,
} from './world'
import type { World } from './world'

const SURFACES = ['terminal', 'desktop'] as const
const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const FULL = ['pull', 'checks', 'statuses', 'runs']

/** One job passed, one still going. */
const RUNNING: Partial<World> = {
  pull: json(pullJson({ statusCheckRollup: [rollJson('build', 'SUCCESS'), rollJson('test', '')] })),
  checks: json(checksJson([checkJson('build', 'success'), checkJson('test', null)])),
  runs: json(runsJson([runJson({ status: 'in_progress', conclusion: null })])),
}
const HOURLY = failed('GraphQL: API rate limit exceeded for user ID 1. (HTTP 403)')
const SHORT_TERM = failed('gh: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)')

/** The stored reading of the test repository's branch, as another session left it. */
function stored(made: ReturnType<typeof engine>): { key: string; value: Record<string, unknown> } {
  const key = [...made.store.keys()].find(one => one.startsWith('reading ')) ?? ''
  return { key, value: made.store.get(key)?.value as Record<string, unknown> }
}

describe('how often GitHub is asked in an hour', () => {
  test('a quiet session: 4 at the start and 4 more in the hour', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.settle()
    expect(asked(made).sort()).toEqual([...FULL].sort())
    await made.clock.advance(HOUR)
    expect(asks(made)).toBeLessThanOrEqual(8)
    expect(asked(made).slice(4)).toEqual(['pull', 'pull', 'pull', 'runs'])
    await made.clock.advance(HOUR)
    expect(asks(made)).toBeLessThanOrEqual(12)
  })

  test('sixty turns and no change: no more than a quiet one', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.settle()
    for (let turn = 0; turn < 60; turn += 1) {
      await $.turn.complete(TURN)
      await made.clock.advance(MINUTE)
    }
    expect(asks(made)).toBeLessThanOrEqual(8)
  })

  test('checks that run for ten minutes: 16 at most, one for each question while they run', async ($, on) => {
    const made = engine(on, world(RUNNING))
    await $.session.start(START)
    await made.clock.settle()
    expect(asks(made)).toBe(4)
    for (let minutes = 2; minutes <= 10; minutes += 2) {
      const before = asks(made)
      await made.clock.advance(2 * MINUTE)
      expect(asked(made).slice(before), `${minutes} minutes`).toEqual(['pull'])
    }
    made.world = world()
    const before = asks(made)
    await made.clock.advance(3 * MINUTE)
    expect(asked(made).slice(before).sort()).toEqual([...FULL].sort())
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe('focus & gate ✓ 2/2 green, 1 review')
    await footer.unmount()
    await made.clock.advance(47 * MINUTE)
    expect(asks(made)).toBeLessThanOrEqual(16)
  })

  test('three sessions on one repository and branch: as many as one', async ($, on) => {
    const made = engine(on, world())
    const others = [another(made, NO_OPTIONS), another(made, NO_OPTIONS)]
    await $.session.start(START)
    for (const one of others) one.start()
    await made.clock.advance(HOUR)
    expect(asks(made)).toBeLessThanOrEqual(8)
    for (const one of others) expect(one.read()?.reading.kind).toBe('pull')
  })

  test('a branch with no pull request: one question each time, shared as well', async ($, on) => {
    const made = engine(on, world({ pull: failed('no pull requests found for branch "feature/retry"') }))
    const other = another(made, NO_OPTIONS)
    await $.session.start(START)
    other.start()
    await made.clock.advance(HOUR)
    expect(asks(made)).toBeLessThanOrEqual(5)
    expect(other.read()?.reading.kind).toBe('no-pull')
    // One opened on the web is found by the next of them.
    made.world = world()
    await made.clock.advance(15 * MINUTE)
    expect(other.read()?.reading.kind).toBe('pull')
  })

  test('a part that is always refused, and a reading that always fails, stay near the same limit', async ($, on) => {
    const made = engine(on, world({ checks: failed('gh: Resource not accessible (HTTP 403)') }))
    await $.session.start(START)
    await made.clock.advance(HOUR)
    expect(asks(made)).toBeLessThanOrEqual(12)
    const before = asks(made)
    await made.clock.advance(4 * HOUR)
    expect(asks(made) - before).toBeLessThanOrEqual(20)

    made.world = world({ pull: failed('HTTP 502') })
    await made.clock.advance(HOUR)
    const failing = asks(made)
    await made.clock.advance(HOUR)
    expect(asks(made) - failing).toBeLessThanOrEqual(4)
  })
})

describe('while checks run', () => {
  test('a check that hangs is asked about less and less', async ($, on) => {
    const made = engine(on, world(RUNNING))
    await $.session.start(START)
    await made.clock.advance(2 * HOUR)
    const before = asks(made)
    await made.clock.advance(HOUR)
    expect(asks(made) - before).toBeLessThanOrEqual(4)
  })

  test('the short list shows how far they are, and is never drawn as green, not even for the jobs that gate', { options: { jobs: 'build' } }, async ($, on) => {
    const later = { ...RUNNING, pull: json(pullJson({ statusCheckRollup: [rollJson('build', ''), rollJson('test', '')] })), checks: json(checksJson([checkJson('build', null), checkJson('test', null)])) }
    const made = engine(on, world(later))
    await $.session.start(START)
    await made.clock.settle()
    made.world = world(RUNNING)
    await made.clock.advance(2 * MINUTE)
    for (const surface of SURFACES) {
      const footer = await $.ui.mount({ ...FOOTER, surface })
      expect(said(await footer.drawn()), surface).toBe('focus & gate … 1/1 green, 1 review')
      await footer.unmount()
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(said(await ui.drawn()), surface).toMatch(/\? Not known[\s\S]*some checks are still running/)
      await ui.unmount()
    }
    made.world = world()
    const before = asks(made)
    await made.clock.advance(2 * MINUTE)
    expect(asked(made).slice(before).sort()).toEqual([...FULL].sort())
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe('focus & gate ✓ 1/1 green, 1 review')
    await footer.unmount()
  })

  test('a run that lists no job yet is found by the question about the runs', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.settle()
    made.world = world({ runs: json(runsJson([runJson(), runJson({ id: 901, check_suite_id: 51, workflow_id: 4, name: 'deploy check', conclusion: 'action_required' })])) })
    await made.clock.advance(HOUR)
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe('focus & gate ✗ 2/3 green, 1 review')
    await footer.unmount()
  })

  test('with that interval off, the slow one holds', { options: { runningSeconds: 0 } }, async ($, on) => {
    const made = engine(on, world(RUNNING))
    await $.session.start(START)
    await made.clock.advance(HOUR)
    expect(asks(made)).toBeLessThanOrEqual(8)
  })
})

describe('when something can have changed', () => {
  const SENT: Partial<World> = { head: out(`${MINE}\n`), sent: out(`${MINE}\n`) }
  const AFTER: Partial<World> = {
    ...SENT,
    pull: json(pullJson({ headRefOid: MINE, statusCheckRollup: [rollJson('build', '')], reviews: [review('bob', 'APPROVED', HEAD, '2026-01-10T11:00:00Z')] })),
    checks: json(checksJson([checkJson('build', null, { head_sha: MINE })])),
    statuses: json({ sha: MINE, state: 'pending', total_count: 0, statuses: [] }),
    runs: json(runsJson([runJson({ head_sha: MINE, status: 'in_progress', conclusion: null })])),
  }

  test('a branch that was sent, by anybody, ends the green at once and is read', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.advance(5 * MINUTE)
    // GitHub still names the head from before for a moment.
    made.world = world(SENT)
    await $.turn.complete(TURN)
    await made.clock.settle()
    for (const surface of SURFACES) {
      const footer = await $.ui.mount({ ...FOOTER, surface })
      expect(said(await footer.drawn()), surface).toBe('focus & gate ? not known')
      await footer.unmount()
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(said(await ui.drawn()), surface).toMatch(/\? Not known[\s\S]*the branch has moved since the last reading/)
      await ui.unmount()
    }
    expect(asked(made).slice(4)).toEqual(['pull'])
    made.world = world(AFTER)
    await made.clock.advance(2 * MINUTE)
    expect(asked(made).slice(5).sort()).toEqual([...FULL].sort())
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe('focus & gate … 0/1 green, review outdated')
    await footer.unmount()
  })

  test('a session that starts while GitHub is still behind draws no green for the old head', async ($, on) => {
    const made = engine(on, world({ ...SENT, distance: out('0\t1\n') }))
    await $.session.start(START)
    await made.clock.settle()
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe('focus & gate ? not known')
    made.world = world({ ...AFTER, distance: out('0\t0\n') })
    await made.clock.advance(2 * MINUTE)
    expect(said(await footer.drawn())).toBe('focus & gate … 0/1 green, review outdated')
    await footer.unmount()
  })

  test('where GitHub keeps naming that head for ten minutes, it is believed', async ($, on) => {
    const made = engine(on, world({ ...SENT, distance: out('0\t1\n') }))
    await $.session.start(START)
    await made.clock.advance(9 * MINUTE)
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe('focus & gate ? not known')
    await made.clock.advance(3 * MINUTE)
    expect(said(await footer.drawn())).toBe('focus & gate ✓ 2/2 green, 1 review, 1 unpushed')
    await footer.unmount()
  })

  test('it is seen without a turn too, from the look at the folder', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.advance(5 * MINUTE)
    made.world = world(AFTER)
    await made.clock.advance(30 * SECOND)
    expect(asks(made)).toBe(8)
  })

  test('a gh command is followed by one question, and many of them by one in two minutes', async ($, on) => {
    const made = engine(on, world({ pull: failed('no pull requests found for branch "feature/retry"') }))
    await $.session.start(START)
    await made.clock.advance(5 * MINUTE)
    expect(asks(made)).toBe(1)
    await $.session.append(sent('call-1', 'git status'))
    await $.turn.complete(TURN)
    await made.clock.settle()
    expect(asks(made)).toBe(1)
    made.world = world()
    await $.session.append(sent('call-2', 'gh pr create --fill'))
    await $.turn.complete(TURN)
    await made.clock.settle()
    expect(asks(made)).toBe(5)
    const before = asks(made)
    for (let index = 0; index < 20; index += 1) {
      await $.session.append(sent(`call-many-${index}`, 'gh run list'))
      await $.turn.complete(TURN)
      await made.clock.advance(30 * SECOND)
    }
    expect(asks(made) - before).toBeLessThanOrEqual(6)
  })

  test('/gate and Refresh read everything, twice in ten seconds only once', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.advance(5 * MINUTE)
    await $.command.run(COMMAND)
    await made.clock.settle()
    expect(asks(made)).toBe(8)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'refresh' })
    expect(asks(made)).toBe(8)
    await made.clock.advance(11 * SECOND)
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'refresh' })
    expect(asks(made)).toBe(12)
    await ui.unmount()
  })

  test('the age on screen moves on by itself', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.settle()
    for (const surface of SURFACES) {
      const footer = await $.ui.mount({ ...FOOTER, surface })
      const ui = await $.ui.mount({ ...PANE, surface })
      const minutes = surface === 'terminal' ? 4 : 10
      await made.clock.set(NOW + minutes * MINUTE)
      expect(said(await footer.drawn()), surface).toBe(`focus & gate ✓ 2/2 green, 1 review, read ${minutes}m ago`)
      expect(said(await ui.drawn()), surface).toContain(`read ${minutes}m ago`)
      await footer.unmount()
      await ui.unmount()
    }
  })

  test('another branch starts over', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.settle()
    made.world = world({ branch: out('other\n'), sent: out(''), pull: failed('no pull requests found for branch "other"') })
    await $.turn.complete(TURN)
    await made.clock.settle()
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe('focus')
    await footer.unmount()
  })
})

describe('sessions share a reading', () => {
  test('a second one draws it with its age and asks nothing', async ($, on) => {
    const made = engine(on, world())
    const first = another(made, NO_OPTIONS)
    first.start()
    await made.clock.advance(5 * MINUTE)
    expect(asks(made)).toBe(4)
    await $.session.start(START)
    await made.clock.settle()
    expect(asks(made)).toBe(4)
    for (const surface of SURFACES) {
      const footer = await $.ui.mount({ ...FOOTER, surface })
      expect(said(await footer.drawn()), surface).toBe('focus & gate ✓ 2/2 green, 1 review, read 5m ago')
      await footer.unmount()
    }
    // Nothing of the reader's own folder or options is in it.
    const { value } = stored(made)
    expect(value).toMatchObject({ host: 'github.com', owner: 'octo', repo: 'demo', branch: 'feature/retry', head: HEAD, askedAt: NOW, seen: { at: NOW, found: { evidence: { local: null } } } })
  })

  test('two that want to read at once make one reading', async (_, on) => {
    const made = engine(on, world())
    const both = [another(made, NO_OPTIONS), another(made, NO_OPTIONS)]
    made.first = async () => void (await made.clock.sleep(2 * SECOND))
    // Asking git takes no time here, so that only GitHub is slow.
    for (const one of both) one.host.run = (inner => async (argv: readonly string[]) => (argv[0] === 'git' ? { ...(made.world[argv[1] === 'rev-parse' ? 'head' : argv[1] === 'branch' ? 'branch' : argv[1] === 'config' ? 'remotes' : 'sent']) } : inner(argv)))(one.host.run)
    for (const one of both) one.start()
    await made.clock.advance(20 * SECOND)
    expect(asks(made)).toBe(4)
    for (const one of both) expect(one.read()?.reading.kind).toBe('pull')
    expect([...made.store.keys()].some(key => key.startsWith('claim '))).toBe(false)
  })

  test('one that died while reading blocks the others for two minutes at most', async ($, on) => {
    const made = engine(on, world())
    made.store.set('claim github.com/octo/demo feature/retry', { value: { until: NOW + CLAIM_MS }, version: 9_000_000 })
    await $.session.start(START)
    await made.clock.advance(CLAIM_MS - 10 * SECOND)
    expect(asks(made)).toBe(0)
    await made.clock.advance(15 * SECOND)
    expect(asks(made)).toBe(4)
  })

  test('a claim that ends too far off, or says nothing, holds nobody', async ($, on) => {
    for (const value of [{ until: NOW + HOUR }, { until: 'soon' }, 'mine', null]) {
      const made = engine(on, world())
      made.store.set('claim github.com/octo/demo feature/retry', { value, version: 9_000_000 })
      const one = another(made, NO_OPTIONS)
      await one.watch.look(one.host, 'look')
      expect(asks(made), JSON.stringify(value)).toBe(4)
    }
    void $
  })

  test('one that does not parse, is for another place or head, or is too old is dropped', async (_, on) => {
    const made = engine(on, world())
    const reader = another(made, NO_OPTIONS)
    await reader.watch.look(reader.host, 'look')
    const { key, value } = stored(made)
    const good = JSON.stringify(value)
    const change = (from: string, to: string): unknown => JSON.parse(good.replaceAll(from, to))
    const cases: [string, unknown, number][] = [
      ['good', value, 0],
      ['text', 'green', 4],
      ['nothing in it', {}, 4],
      ['another form', { ...value, form: 2 }, 4],
      ['another repository', { ...value, repo: 'other' }, 4],
      ['another host', { ...value, host: 'git.example.com' }, 4],
      ['another branch', { ...value, branch: 'main' }, 4],
      ["another repository's pull request", change('"repo":"demo","number"', '"repo":"other","number"'), 4],
      ['a head it does not hold', { ...value, head: OLD }, 4],
      ['a head that is no commit', change(HEAD, 'HEAD'), 4],
      ['a job with no status', change('"status":"completed","conclusion":"success","startedAt"', '"conclusion":"success","startedAt"'), 4],
      ['a state nobody has heard of', change('"state":"open"', '"state":"ajar"'), 4],
      ['from the future', change(String(NOW), String(NOW + MINUTE)), 4],
      ['too old', change(String(NOW), String(NOW - 46 * MINUTE)), 4],
      ['too old, though a part was asked for since', change(`"at":${NOW}`, `"at":${NOW - 46 * MINUTE}`), 4],
    ]
    for (const [name, one, expected] of cases) {
      made.store.set(key, { value: one, version: 9_000_000 })
      const before = asks(made)
      const second = another(made, NO_OPTIONS)
      await second.watch.look(second.host, 'look')
      expect(asks(made) - before, name).toBe(expected)
      expect(second.read()?.reading.kind, name).toBe('pull')
    }
  })

  test("a reading of a head that this folder's own remote branch has passed is dropped", async (_, on) => {
    const made = engine(on, world())
    const reader = another(made, NO_OPTIONS)
    await reader.watch.look(reader.host, 'look')
    const ahead = another(made, NO_OPTIONS, { head: out(`${MINE}\n`), sent: out(`${MINE}\n`), distance: out('0\t1\n') })
    await ahead.watch.look(ahead.host, 'look')
    expect(asks(made)).toBe(8)
    expect(ahead.read()?.reading.kind).toBe('refused')
    // One that only lacks commits is not ahead of it, and takes it.
    const behind = another(made, NO_OPTIONS, { head: out(`${OLD}\n`), sent: out(`${OLD}\n`), distance: out('1\t0\n') })
    await behind.watch.look(behind.host, 'look')
    expect(asks(made)).toBe(8)
  })

  test('with a store that rejects, each reads alone and within the same limits', async ($, on) => {
    const made = engine(on, world())
    made.isStoreBroken = true
    await $.session.start(START)
    await made.clock.settle()
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe('focus & gate ✓ 2/2 green, 1 review')
    await footer.unmount()
    await made.clock.advance(HOUR)
    expect(asks(made)).toBeLessThanOrEqual(8)
  })

  test('what nobody wrote to for a day is removed', async (_, on) => {
    const made = engine(on, world())
    made.store.set('reading github.com/octo/demo gone', { value: { askedAt: NOW - 25 * HOUR }, version: 9_000_000 })
    made.store.set('reading github.com/octo/demo recent', { value: { askedAt: NOW - HOUR }, version: 9_000_001 })
    const one = another(made, NO_OPTIONS)
    await one.watch.look(one.host, 'look')
    expect([...made.store.keys()].sort()).toEqual(['reading github.com/octo/demo feature/retry', 'reading github.com/octo/demo recent'])
  })

  test('the repository is the one gh would take, and no password is read into it', () => {
    const demo = { host: 'github.com', owner: 'octo', repo: 'demo' }
    for (const address of [
      'https://github.com/octo/demo',
      'https://github.com/Octo/Demo.git',
      'https://user:secret@github.com/octo/demo.git/',
      'git@github.com:octo/demo.git',
      'ssh://git@github.com/octo/demo',
      'ssh://git@ssh.github.com:443/octo/demo.git',
    ]) {
      expect(placeOf(address), address).toEqual(demo)
    }
    for (const address of ['', '/srv/git/demo', '../demo', 'work:octo/demo', 'https://github.com/octo', 'https://github.com/octo/demo/tree']) expect(placeOf(address), address).toBe(null)
    const fork = 'remote.origin.url https://github.com/alice/demo\nremote.upstream.url https://github.com/octo/demo\n'
    expect(placeIn(fork)).toEqual(demo)
    expect(placeIn(`${fork}remote.origin.gh-resolved base\n`)).toEqual({ ...demo, owner: 'alice' })
    expect(placeIn('remote.origin.url https://github.com/alice/demo\nremote.origin.gh-resolved octo/demo\n')).toEqual(demo)
    expect(placeIn('')).toBe(null)
  })
})

describe("GitHub's request limit", () => {
  const MOVED = json(pullJson({ reviews: [review('bob', 'APPROVED', OLD, '2026-01-10T09:00:00Z')] }))
  const limits = (reset: number): World['limits'] => json({ resources: { core: { remaining: 4000, reset: 1 }, graphql: { remaining: 0, reset: reset / 1000 } } })

  test('after a green reading nothing is green anywhere, nobody asks until the reset, and then it is read again', async ($, on) => {
    const made = engine(on, world({ pull: MOVED }))
    await $.session.start(START)
    await made.clock.settle()
    const other = another(made, NO_OPTIONS)
    other.start()
    await made.clock.settle()
    expect(other.read()?.reading.kind).toBe('pull')

    const reset = NOW + 45 * MINUTE
    made.world = world({ pull: HOURLY, limits: limits(reset) })
    await made.clock.advance(16 * MINUTE)
    expect(asked(made).slice(4)).toEqual(['pull', 'limits'])
    expect(other.read()?.reading.kind).toBe('limited')
    const command = 'gh pr merge 7 --squash'
    await $.session.append(sent('call-1', command))
    await made.clock.settle()
    for (const surface of SURFACES) {
      const footer = await $.ui.mount({ ...FOOTER, surface })
      expect(said(await footer.drawn()), surface).toBe("focus & gate ? not known: GitHub's request limit")
      await footer.unmount()

      const ui = await $.ui.mount({ ...PANE, surface })
      expect(said(await ui.drawn()), surface).toMatch(/\? Not known[\s\S]*hourly request limit is used up. It is asked again in 29 minutes/)
      expect(said(await ui.drawn()), surface).toMatch(/refused \dm ago/)
      expect(said(await ui.drawn()), surface).not.toMatch(/green|Ready|✓/)
      await ui.press({ key: 'refresh' })
      await made.clock.advance(11 * SECOND)
      await ui.press({ key: 'refresh' })
      await ui.unmount()

      const band = await $.ui.mount({ ...BAND, surface })
      expect(said(await band.drawn()), surface).toMatch(/\? #7's gate is not known: GitHub's request limit, asked again in 29 minutes/)
      await band.unmount()

      const merge = await $.ui.mount({ ...row('call-1', command), surface })
      expect(said(await merge.drawn()), surface).toContain("? gate not known: GitHub refused: this account's hourly request limit is used up")
      expect(said(await merge.drawn()), surface).not.toMatch(/green|ready/)
      await merge.unmount()
    }
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    await band.press({ key: 'hide' })
    expect(await band.find({ key: 'hide' })).toBe(undefined)
    await band.unmount()

    made.world = world()
    await made.clock.set(reset - 30 * SECOND)
    expect(asks(made)).toBe(6)
    await made.clock.advance(2 * MINUTE)
    // One of the two reads, for both.
    expect(asked(made).slice(6).sort()).toEqual([...FULL].sort())
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toContain('gate ✓ 2/2 green, 1 review')
    await footer.unmount()
    expect(other.read()?.reading.kind).toBe('pull')
    expect([...made.store.keys()].some(key => key.startsWith('pause '))).toBe(false)
  })

  test('with no reset to go by the pauses grow, up to an hour', async ($, on) => {
    const made = engine(on, world({ checks: SHORT_TERM }))
    await $.session.start(START)
    await made.clock.settle()
    // The short-term limit has no reset time, and GitHub asks for silence, so that one is not even asked for.
    expect(asked(made)).not.toContain('limits')
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe("focus & gate ? not known: GitHub's request limit")
    await footer.unmount()
    // Each try is four questions at most: after 2, 6, 14, 30 and 62 minutes.
    await made.clock.advance(HOUR + 5 * MINUTE)
    expect(asks(made)).toBeLessThanOrEqual(6 * 4)
    const before = asks(made)
    await made.clock.advance(3 * HOUR)
    expect(asks(made) - before).toBeLessThanOrEqual(3 * 4)
  })

  test('a merge command that runs into it takes the green away everywhere', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.settle()
    made.world = world({ pull: HOURLY })
    await $.session.append(sent('call-1', 'gh pr merge 7'))
    await made.clock.settle()
    for (const surface of SURFACES) {
      const merge = await $.ui.mount({ ...row('call-1', 'gh pr merge 7'), surface })
      expect(said(await merge.drawn()), surface).toContain('? gate not known: GitHub refused')
      await merge.unmount()
      const footer = await $.ui.mount({ ...FOOTER, surface })
      expect(said(await footer.drawn()), surface).toBe("focus & gate ? not known: GitHub's request limit")
      await footer.unmount()
    }
    // During the pause a further merge command is not a reason to ask either.
    const before = asks(made)
    await $.session.append(sent('call-2', 'gh pr merge 7'))
    await made.clock.settle()
    expect(asks(made)).toBe(before)
  })

  test('an answer that was still on its way when GitHub refused is not drawn after the refusal', async ($, on) => {
    const made = engine(on, world())
    made.first = async argv => {
      if (argv.at(-1)?.includes('/check-runs?') === true) await made.clock.sleep(5 * SECOND)
      return argv.includes('7') ? HOURLY : undefined
    }
    await $.session.start(START)
    await made.clock.advance(2 * SECOND)
    await $.session.append(sent('call-1', 'gh pr merge 7'))
    await made.clock.advance(20 * SECOND)
    const footer = await $.ui.mount({ ...FOOTER, surface: 'terminal' })
    expect(said(await footer.drawn())).toBe("focus & gate ? not known: GitHub's request limit")
    await footer.unmount()
  })

  describe('reached while a merge command is being read', () => {
    /** The merge's own questions are answered; its check runs take ten seconds, and everybody else is refused after two. */
    const hold = (made: ReturnType<typeof engine>): void => {
      made.first = async argv => {
        if (argv.at(-1)?.includes('/check-runs?') === true) await made.clock.sleep(10 * SECOND)
        if (argv[2] !== 'view' || argv.includes('7')) return undefined
        await made.clock.sleep(2 * SECOND)
        return HOURLY
      }
    }
    const rowOf = async ($: Parameters<TestBody>[0], surface: (typeof SURFACES)[number]): Promise<string> => {
      const merge = await $.ui.mount({ ...row('call-1', 'gh pr merge 7'), surface })
      const text = said(await merge.drawn())
      await merge.unmount()
      return text
    }

    for (const [name, isBroken] of [
      ['by a reading of this session', false],
      ['by a reading of this session, with a store that rejects', true],
    ] as const) {
      for (const isAfter of [true, false]) {
        test(`${name} that was sent ${isAfter ? 'after' : 'before'} it: the merge's gate is not known`, async ($, on) => {
          const made = engine(on, world())
          made.isStoreBroken = isBroken
          await $.session.start(START)
          await made.clock.advance(MINUTE)
          hold(made)
          if (!isAfter) await $.command.run(COMMAND)
          await made.clock.advance(SECOND)
          await $.session.append(sent('call-1', 'gh pr merge 7'))
          await made.clock.advance(SECOND)
          if (isAfter) await $.command.run(COMMAND)
          await made.clock.advance(5 * SECOND)
          for (const surface of SURFACES) expect(await rowOf($, surface), surface).toContain('gate: reading…')
          await made.clock.advance(20 * SECOND)
          for (const surface of SURFACES) {
            const text = await rowOf($, surface)
            expect(text, surface).toContain("? gate not known: GitHub refused: this account's hourly request limit is used up")
            expect(text, surface).not.toMatch(/green|ready/)
          }
          // The pause that began then holds for the next one as well, with or without the store.
          const before = asks(made)
          await $.session.append(sent('call-2', 'gh pr merge 7'))
          await made.clock.settle()
          expect(asks(made)).toBe(before)
        })
      }
    }

    test('and answered while GitHub is still being asked when its limit starts again: not known', async ($, on) => {
      const made = engine(on, world())
      await $.session.start(START)
      await made.clock.advance(MINUTE)
      hold(made)
      const first = made.first
      made.first = async argv => {
        if (argv.at(-1) === 'rate_limit') await made.clock.sleep(20 * SECOND)
        return first?.(argv)
      }
      await $.session.append(sent('call-1', 'gh pr merge 7'))
      await made.clock.advance(SECOND)
      await $.command.run(COMMAND)
      // Refused after three seconds, answered after ten, and the time is named after 23.
      await made.clock.advance(14 * SECOND)
      expect(await rowOf($, 'terminal')).not.toMatch(/green|ready/)
      await made.clock.advance(20 * SECOND)
      expect(await rowOf($, 'terminal')).toContain('? gate not known: GitHub refused')
    })

    test('by another session: not known either', async ($, on) => {
      const made = engine(on, world())
      const other = another(made, NO_OPTIONS)
      hold(made)
      await $.session.append(sent('call-1', 'gh pr merge 7'))
      await made.clock.advance(SECOND)
      await Promise.all([other.watch.look(other.host, 'ask'), made.clock.advance(5 * SECOND)])
      expect(other.read()?.reading.kind).toBe('limited')
      await made.clock.advance(20 * SECOND)
      for (const surface of SURFACES) {
        const text = await rowOf($, surface)
        expect(text, surface).toContain('? gate not known: GitHub refused')
        expect(text, surface).not.toMatch(/green|ready/)
      }
    })

    test('by another merge command on another host, with a store that rejects: not known', async ($, on) => {
      const made = engine(on, world({ pull: json(pullJson({ url: 'https://git.example.com/octo/demo/pull/7' })) }))
      made.isStoreBroken = true
      made.first = async argv => {
        if (argv.at(-1)?.includes('/check-runs?') === true) await made.clock.sleep(10 * SECOND)
        if (!argv.includes('8')) return undefined
        await made.clock.sleep(2 * SECOND)
        return HOURLY
      }
      const command = 'gh pr merge 7 --repo git.example.com/octo/demo'
      await $.session.append(sent('call-1', command))
      await $.session.append(sent('call-2', 'gh pr merge 8 --repo git.example.com/octo/demo'))
      await made.clock.advance(20 * SECOND)
      const merge = await $.ui.mount({ ...row('call-1', command), surface: 'terminal' })
      expect(said(await merge.drawn())).toContain('? gate not known: GitHub refused')
      await merge.unmount()
    })

    test('a pause of this session holds for its own host only, and until it is over', async ($, on) => {
      const made = engine(on, world({ pull: HOURLY }))
      await $.session.start(START)
      await made.clock.settle()
      made.world = world({ pull: json(pullJson({ url: 'https://git.example.com/octo/demo/pull/7' })) })
      for (const [id, command, words] of [
        ['call-2', 'gh pr merge 7 --repo git.example.com/octo/demo', '✓ gate at this merge: ready to merge'],
        ['call-3', 'gh pr merge 7 --repo octo/demo', '? gate not known: GitHub refused'],
      ] as const) {
        await $.session.append(sent(id, command))
        await made.clock.settle()
        const merge = await $.ui.mount({ ...row(id, command), surface: 'terminal' })
        expect(said(await merge.drawn()), id).toContain(words)
        await merge.unmount()
      }
      made.world = world()
      await made.clock.advance(3 * MINUTE)
      await $.session.append(sent('call-1', 'gh pr merge 7'))
      await made.clock.settle()
      expect(await rowOf($, 'terminal')).toContain('✓ gate at this merge: ready to merge')
    })

    test('a pause that was over before, or that is for another host, takes nothing from it', async ($, on) => {
      const made = engine(on, world())
      const pause = { host: 'github.com', since: NOW - 10 * MINUTE, until: NOW - MINUTE, count: 1, why: 'over' }
      made.store.set('pause github.com', { value: pause, version: 9_000_000 })
      made.store.set('pause git.example.com', { value: { ...pause, host: 'git.example.com', until: NOW + MINUTE }, version: 9_000_001 })
      await $.session.append(sent('call-1', 'gh pr merge 7'))
      await made.clock.settle()
      expect(await rowOf($, 'terminal')).toContain('✓ gate at this merge: ready to merge')
    })
  })

  test('an answer asked for just before a merge command was refused is not drawn after it, and the pause stands', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.advance(MINUTE)
    // The merge is sent first and refused after three seconds; the reading sent in between is answered later still.
    made.first = async argv => {
      if (argv.at(-1)?.includes('/check-runs?') === true) await made.clock.sleep(10 * SECOND)
      if (!argv.includes('7')) return undefined
      await made.clock.sleep(3 * SECOND)
      return HOURLY
    }
    await $.session.append(sent('call-1', 'gh pr merge 7'))
    await made.clock.advance(SECOND)
    await $.command.run(COMMAND)
    await made.clock.advance(20 * SECOND)
    for (const surface of SURFACES) {
      const footer = await $.ui.mount({ ...FOOTER, surface })
      expect(said(await footer.drawn()), surface).toBe("focus & gate ? not known: GitHub's request limit")
      await footer.unmount()
    }
    expect([...made.store.keys()]).toContain('pause github.com')
  })

  test('the refusals gh prints are told apart from others', () => {
    for (const text of ['gh: API rate limit exceeded for user ID 1. (HTTP 403)', 'GraphQL: API rate limit already exceeded for user ID 1.', 'HTTP 403: API rate limit exceeded for installation']) expect(limitIn(text), text).toBe('hourly')
    for (const text of ['gh: You have exceeded a secondary rate limit. (HTTP 403)', 'You have triggered an abuse detection mechanism', 'gh: Too Many Requests (HTTP 429)']) expect(limitIn(text), text).toBe('short')
    for (const text of ['', 'HTTP 403: Resource not accessible', 'no pull requests found for branch "rate-limit"', 'HTTP 502']) expect(limitIn(text), text).toBe(null)
  })

  test('a reset or a stored pause is taken only when it makes sense', () => {
    const at = (remaining: unknown, reset: unknown): number | null => parseReset({ resources: { core: { remaining, reset } } }, 'core', NOW)
    expect(at(0, NOW / 1000 + 60)).toBe(NOW + MINUTE)
    for (const [remaining, reset] of [[0, NOW / 1000 - 1], [0, NOW / 1000 + 2 * 3600], [12, NOW / 1000 + 60], [0, 'soon'], [undefined, undefined]]) expect(at(remaining, reset), String(reset)).toBe(null)
    for (const data of [null, {}, { resources: null }, 'x']) expect(parseReset(data, 'core', NOW)).toBe(null)

    const pause = pauseAfter(null, 'github.com', 'why', null, NOW)
    expect(pause.until).toBe(NOW + 2 * MINUTE)
    expect(pauseAfter({ ...pause, count: 3 }, 'github.com', 'why', null, NOW).until).toBe(NOW + 16 * MINUTE)
    expect(pauseAfter({ ...pause, count: 90 }, 'github.com', 'why', null, NOW).until).toBe(NOW + HOUR)
    expect(parsePause(pause, 'github.com', NOW)).toEqual(pause)
    for (const odd of [{ ...pause, host: 'git.example.com' }, { ...pause, until: NOW + 24 * HOUR }, { ...pause, since: NOW + 1 }, { ...pause, count: 0 }, { ...pause, why: 1 }, null, 'wait']) expect(parsePause(odd, 'github.com', NOW), JSON.stringify(odd)).toBe(null)
  })
})

describe('a merge command', () => {
  test('gets a reading of its own, whatever is on screen or shared', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.advance(5 * MINUTE)
    made.world = world({ checks: json(checksJson([checkJson('build', 'failure')])) })
    const before = asks(made)
    for (const [id, command] of [
      ['call-1', 'gh pr merge --squash'],
      ['call-2', 'gh pr merge 7'],
    ] as const) {
      await $.session.append(sent(id, command))
      await made.clock.settle()
      for (const surface of SURFACES) {
        const merge = await $.ui.mount({ ...row(id, command), surface })
        expect(said(await merge.drawn()), id).toMatch(/✗ gate at this merge: not ready[\s\S]*✗ 0\/1 green/)
        await merge.unmount()
      }
    }
    expect(asked(made).slice(before).sort()).toEqual([...FULL, ...FULL].sort())
  })
})

describe('with the timer off', () => {
  test('nothing is asked by the clock, and a branch that was sent still is', { options: { refreshSeconds: 0 } }, async ($, on) => {
    const made = engine(on, world(RUNNING))
    await $.session.start(START)
    await made.clock.advance(2 * HOUR)
    expect(asks(made)).toBe(4)
    made.world = world({ sent: out(`${MINE}\n`), head: out(`${MINE}\n`) })
    await made.clock.advance(HOUR)
    expect(asks(made)).toBeGreaterThan(4)
    expect(asks(made)).toBeLessThanOrEqual(8)
  })

  test("another session's reading is taken at the start only when it is fresh", async (_, on) => {
    const made = engine(on, world())
    const off = optionsFrom({ refreshSeconds: 0 })
    const first = another(made, off)
    await first.watch.look(first.host, 'look')
    await made.clock.advance(MINUTE)
    const second = another(made, off)
    await second.watch.look(second.host, 'look')
    expect(asks(made)).toBe(4)
    await made.clock.advance(5 * MINUTE)
    const third = another(made, off)
    await third.watch.look(third.host, 'look')
    expect(asks(made)).toBeGreaterThan(4)
  })
})
