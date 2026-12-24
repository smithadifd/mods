import { describe, expect, test } from 'claude-code/testing'

import { READS } from '../hooks/commands'
import { BAND, COMMAND, FOOTER, HEAD, MINE, OLD, PANE, START, TURN, asks, checkJson, checksJson, engine, failed, json, out, partOf, pullJson, review, row, runJson, runsJson, said, sent, world } from './world'
import type { World } from './world'

const SURFACES = ['terminal', 'desktop'] as const
const NONE = json(checksJson([]))
const NO_RUNS = json(runsJson([]))

/** Two slow intervals: every fourth question is about the workflow runs, so one alone may not see the pull request. */
const HALF_HOUR = 1_800_000

describe('the pane and the status segment, on both surfaces', () => {
  const cases: { name: string; world: Partial<World>; segment: string | null; pane: RegExp[]; never?: RegExp }[] = [
    {
      name: 'ready',
      world: {},
      segment: 'gate ✓ 2/2 green, 1 review',
      pane: [/✓ Ready to merge/, /2 of 2 green on 1a2b3c4/, /✓ approved\s+this head\s+1h ago\s+bob/, /the same commit/],
      never: /Not ready|Not known/,
    },
    {
      name: 'no repository',
      world: { head: failed('fatal: not a git repository (or any of the parent directories): .git', 128) },
      segment: null,
      pane: [/No repository here/],
      never: /Ready/,
    },
    { name: 'no branch', world: { branch: out('\n') }, segment: null, pane: [/No branch checked out/], never: /Ready/ },
    {
      name: 'no remote',
      world: { pull: failed('no git remotes found') },
      segment: null,
      pane: [/No GitHub repository/],
      never: /Ready/,
    },
    {
      name: 'no pull request',
      world: { pull: failed('no pull requests found for branch "feature/retry"') },
      segment: null,
      pane: [/No pull request/, /feature\/retry/],
      never: /Ready/,
    },
    {
      name: 'a draft',
      world: { pull: json(pullJson({ isDraft: true, mergeStateStatus: 'DRAFT' })) },
      segment: 'gate ✓ 2/2 green, 1 review, draft',
      pane: [/✗ Not ready/, /it is still a draft/],
      never: /Ready to merge/,
    },
    {
      name: 'a run on an older head',
      world: { checks: NONE, runs: NO_RUNS, lastRun: json(runsJson([runJson({ head_sha: OLD })])) },
      segment: 'gate ? jobs not known, 1 review',
      pane: [/\? Not known/, /nothing has run on this head; the branch's last run was for 9f8e7d6/],
      never: /Ready to merge|✓ passed/,
    },
    {
      name: 'an answer for an older head',
      world: { checks: json(checksJson([checkJson('build', 'success', { head_sha: OLD })])) },
      segment: 'gate ? jobs not known, 1 review',
      pane: [/\? Not known/, /not for the commit that was asked about/],
      never: /Ready to merge|✓ passed/,
    },
    {
      name: 'skipped, cancelled and neutral jobs',
      world: { checks: json(checksJson([checkJson('build', 'success'), checkJson('lint', 'skipped'), checkJson('e2e', 'cancelled'), checkJson('docs', 'neutral')])) },
      segment: 'gate ○ 1/4 green, 1 skipped, 1 review',
      pane: [/✗ Not ready/, /1 of 4 green on 1a2b3c4, 1 skipped/, /○ skipped/, /○ cancelled/, /○ neutral/, /3 of 4 jobs not green/],
      never: /Ready to merge/,
    },
    {
      name: 'a conclusion nobody has heard of',
      world: { checks: json(checksJson([checkJson('build', 'success'), checkJson('lint', 'splendid')])) },
      segment: 'gate ? 1/2 green, 1 review',
      pane: [/✗ Not ready/, /\? not known/],
      never: /Ready to merge/,
    },
    {
      name: 'a head that moved after the review',
      world: { pull: json(pullJson({ reviews: [review('bob', 'APPROVED', OLD, '2026-01-10T09:00:00Z')] })) },
      segment: 'gate ✓ 2/2 green, review outdated',
      pane: [/✗ Not ready/, /the head moved after the last review, from 9f8e7d6 to 1a2b3c4/, /on 9f8e7d6/],
      never: /Ready to merge/,
    },
    {
      name: 'commits that are not on the pull request',
      world: { head: out(`${MINE}\n`), distance: out('0\t2\n') },
      segment: 'gate ✓ 2/2 green, 1 review, 2 unpushed',
      pane: [/✗ Not ready/, /! 2 commits not on the pull request/, /5c4d3e2f1a0b/],
      never: /Ready to merge|same commit/,
    },
    {
      name: 'a folder git cannot compare',
      world: { head: out(`${MINE}\n`), distance: failed('fatal: bad object', 128) },
      segment: 'gate ✓ 2/2 green, 1 review, another commit here',
      pane: [/\? Not known/, /another commit; fetch to compare/],
      never: /Ready to merge|same commit/,
    },
    {
      name: 'a refused read of the pull request',
      world: { pull: failed('To get started with GitHub CLI, please run:  gh auth login', 4) },
      segment: 'gate ? not known',
      pane: [/\? Not known/, /gh auth login/],
      never: /Ready|green/,
    },
    {
      name: 'a refused read of the checks',
      world: { checks: failed('gh: Resource not accessible by integration (HTTP 403)') },
      segment: 'gate ? jobs not known, 1 review',
      pane: [/\? Not known/, /HTTP 403/],
      never: /Ready to merge|green on/,
    },
    {
      name: 'an answer cut short of its own count',
      world: { checks: json(checksJson([checkJson('build', 'success')], 3)) },
      segment: 'gate ? jobs not known, 1 review',
      pane: [/only 1 of 3 rows came back/],
      never: /Ready to merge/,
    },
    {
      name: 'an answer that is not JSON',
      world: { pull: out('<html>') },
      segment: 'gate ? not known',
      pane: [/the answer was not JSON/],
      never: /Ready|green/,
    },
    {
      name: 'a merged pull request',
      world: { pull: json(pullJson({ state: 'MERGED' })) },
      segment: null,
      pane: [/This pull request is merged/],
      never: /Ready to merge|Merge line/,
    },
  ]

  for (const one of cases) {
    test(one.name, async ($, on) => {
      const { clock } = engine(on, world(one.world))
      await $.session.start(START)
      await clock.settle()
      for (const surface of SURFACES) {
        const footer = await $.ui.mount({ ...FOOTER, surface })
        // What stood in the row before stays, and the mod adds one segment or none.
        expect(said(await footer.drawn()), surface).toBe(one.segment === null ? 'focus' : `focus & ${one.segment}`)
        await footer.unmount()

        const ui = await $.ui.mount({ ...PANE, surface })
        const text = said(await ui.drawn())
        for (const pattern of one.pane) expect(text, surface).toMatch(pattern)
        if (one.never !== undefined) expect(text, surface).not.toMatch(one.never)
        await ui.unmount()
      }
    })
  }

  test('a list longer than one page is read to its end', async ($, on) => {
    const made = engine(on, world())
    const hundred = Array.from({ length: 100 }, (_, index) => checkJson(`shard ${index}`, 'success'))
    made.first = async argv => {
      const address = argv.at(-1) ?? ''
      return address.includes('/check-runs?') ? json(checksJson(address.endsWith('page=1') ? hundred : [checkJson('the last one', 'failure')], 101)) : undefined
    }
    await $.session.start(START)
    await made.clock.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(said(await ui.drawn())).toContain('100 of 101 green')
    await ui.unmount()
  })

  test('the pane says so before anything is read, and Copy takes the pinned line and runs nothing', async ($, on) => {
    const { clock, seen, copies, toasts } = engine(on, world())
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(said(await ui.drawn())).toMatch(/Not read yet/)
      await ui.unmount()
    }
    await $.command.run(COMMAND)
    await clock.settle()
    const before = seen.length
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.find({ type: 'Text', text: /^gh pr merge/ }))?.text).toBe(`gh pr merge 7 --repo octo/demo --match-head-commit ${HEAD}`)
      await ui.press({ key: 'copy' })
      await ui.unmount()
    }
    expect(copies).toEqual(Array.from({ length: 2 }, () => `gh pr merge 7 --repo octo/demo --match-head-commit ${HEAD}`))
    expect(toasts).toEqual(['Copied the merge line', 'Copied the merge line'])
    expect(seen.length).toBe(before)
  })
})

describe('the band', () => {
  const MOVED = { pull: json(pullJson({ reviews: [review('bob', 'APPROVED', OLD, '2026-01-10T09:00:00Z')] })) }

  test('is drawn only while the head has moved, hides for that move, and shows again for the next', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.settle()
    for (const surface of SURFACES) {
      made.world = world()
      await made.clock.advance(HALF_HOUR)
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(await ui.find({ key: 'hide' }), surface).toBe(undefined)

      const next = surface === 'terminal' ? MOVED.pull : json(pullJson({ headRefOid: MINE, reviews: [review('bob', 'APPROVED', OLD, '2026-01-10T09:00:00Z')] }))
      made.world = world({ pull: next })
      await made.clock.advance(HALF_HOUR)
      expect(said(await ui.drawn()), surface).toMatch(/! #7 moved after bob's review: 9f8e7d6 is now (?:1a2b3c4|5c4d3e2)/)
      await ui.press({ key: 'hide' })
      expect(await ui.find({ key: 'hide' }), surface).toBe(undefined)
      await made.clock.advance(HALF_HOUR)
      expect(await ui.find({ key: 'hide' }), surface).toBe(undefined)
      await ui.unmount()
    }
  })

  test('is gone once the new head is reviewed, and yields to a survey', async ($, on) => {
    const made = engine(on, world(MOVED))
    await $.session.start(START)
    await made.clock.settle()
    const survey = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'terminal' })
    expect(await survey.find({ key: 'hide' })).toBe(undefined)
    await survey.unmount()
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    expect(await ui.find({ key: 'hide' })).toBeDefined()
    made.world = world()
    await made.clock.advance(HALF_HOUR)
    expect(await ui.find({ key: 'hide' })).toBe(undefined)
    await ui.unmount()
  })
})

describe('under a merge command', () => {
  test('the row keeps the gate as it stood when the command was sent', async ($, on) => {
    const made = engine(on, world())
    const command = `gh pr merge 7 --squash --match-head-commit ${HEAD}`
    await $.session.append(sent('call-1', command))
    await made.clock.settle()
    // Everything turns red afterwards; the row does not.
    made.world = world({ checks: json(checksJson([checkJson('build', 'failure')])) })
    await made.clock.advance(120_000)
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...row('call-1', command), surface })
      const text = said(await ui.drawn())
      expect(text, surface).toMatch(/✓ gate at this merge: ready to merge\s+#7 on 1a2b3c4, ✓ 2\/2 green, 1 review/)
      expect(text, surface).toContain('the command is pinned to this head')
      expect(await ui.keepsBeneath(), surface).toBe(true)
      await ui.unmount()
    }
    expect(made.seen.find(argv => argv[2] === 'view')).toEqual(['gh', 'pr', 'view', '7', '--json', READS.pullByNumber[5]])
  })

  test('a pull request that was merged already is not known: neither ready nor not ready', async ($, on) => {
    const merged = { mergeStateStatus: 'UNKNOWN', state: 'MERGED' }
    const worlds: [string, string, Partial<World>][] = [
      ['all green and approved', 'gh pr merge 7', { pull: json(pullJson(merged)) }],
      ['with no name', 'gh pr merge --squash', { pull: json(pullJson(merged)) }],
      ['pinned to another head', `gh pr merge 7 --match-head-commit ${OLD}`, { pull: json(pullJson(merged)) }],
      ['a job failed', 'gh pr merge 7', { pull: json(pullJson(merged)), checks: json(checksJson([checkJson('build', 'failure')])) }],
      ['nobody approved', 'gh pr merge 7', { pull: json(pullJson({ ...merged, reviews: [] })) }],
      ['the folder has moved on', 'gh pr merge 7', { pull: json(pullJson(merged)), head: out(`${MINE}\n`), distance: out('0\t2\n') }],
    ]
    const made = engine(on, world())
    for (const [index, [name, command, answers]] of worlds.entries()) {
      made.world = world(answers)
      await $.session.append(sent(`merged-${index}`, command))
      await made.clock.settle()
      for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...row(`merged-${index}`, command), surface })
        const text = said(await ui.drawn())
        expect(text, `${name}, ${surface}`).toContain('? gate not known: the pull request was already merged when it was read')
        expect(text, `${name}, ${surface}`).not.toMatch(/\bready\b|green|✓|✗/)
        await ui.unmount()
      }
    }
  })

  describe("and the folder's own commits", () => {
    /** The folder has two commits that were not sent. */
    const UNSENT: Partial<World> = { head: out(`${MINE}\n`), distance: out('0\t2\n') }
    const own: [string, string, Partial<World>][] = [
      ['with no name', 'gh pr merge --squash', {}],
      ['by number', 'gh pr merge 7', {}],
      ['by branch', 'gh pr merge feature/retry', {}],
      ['by number and repository', 'gh pr merge 7 --repo octo/demo', {}],
      ['by branch and repository', 'gh pr merge feature/retry -R github.com/octo/demo', {}],
      ['by address', 'gh pr merge https://github.com/octo/demo/pull/7', {}],
      ['by a name in capitals', 'gh pr merge 7 --repo Octo/Demo', { pull: json(pullJson({ url: 'https://github.com/Octo/Demo/pull/7' })) }],
    ]
    for (const [name, command, answers] of own) {
      test(`its own pull request, ${name}: not ready while a commit was not sent`, async ($, on) => {
        const made = engine(on, world({ ...UNSENT, ...answers }))
        await $.session.append(sent('call-1', command))
        await made.clock.settle()
        for (const surface of SURFACES) {
          const ui = await $.ui.mount({ ...row('call-1', command), surface })
          expect(said(await ui.drawn()), surface).toMatch(/✗ gate at this merge: not ready[\s\S]*2 commits in this folder are not on the pull request/)
          await ui.unmount()
        }
        // The comparison is git's alone: GitHub is asked the four questions of a full reading.
        expect(asks(made)).toBe(4)

        made.world = world({ ...UNSENT, ...answers, distance: failed('fatal: bad object', 128) })
        await $.session.append(sent('call-2', command))
        await made.clock.settle()
        const ui = await $.ui.mount({ ...row('call-2', command), surface: 'terminal' })
        expect(said(await ui.drawn())).toMatch(/\? gate at this merge: not known[\s\S]*git cannot compare the two/)
        await ui.unmount()

        // Once they are sent, nothing stands in the way.
        made.world = world(answers)
        await $.session.append(sent('call-3', command))
        await made.clock.settle()
        const sentOff = await $.ui.mount({ ...row('call-3', command), surface: 'terminal' })
        expect(said(await sentOff.drawn())).toContain('✓ gate at this merge: ready to merge')
        await sentOff.unmount()
      })
    }

    const others: [string, string, Partial<World>][] = [
      ['another pull request', 'gh pr merge 8', { pull: json(pullJson({ number: 8, headRefName: 'feature/other', url: 'https://github.com/octo/demo/pull/8' })) }],
      ['a branch of the same name in a fork', 'gh pr merge 7', { pull: json(pullJson({ isCrossRepository: true })) }],
      ['a branch of the same name in another repository', 'gh pr merge 7 --repo octo/other', { pull: json(pullJson({ url: 'https://github.com/octo/other/pull/7' })) }],
      ["a branch of the same name with another owner", 'gh pr merge 7 --repo alice/demo', { pull: json(pullJson({ url: 'https://github.com/alice/demo/pull/7' })) }],
      ['a branch of the same name on another host', 'gh pr merge 7 --repo git.example.com/octo/demo', { pull: json(pullJson({ url: 'https://git.example.com/octo/demo/pull/7' })) }],
      ['a folder whose repository cannot be told', 'gh pr merge 7', { remotes: out('') }],
      ['a folder with no branch', 'gh pr merge 7', { branch: out('\n') }],
      ['no repository here', 'gh pr merge 7 --repo octo/demo', { head: failed('fatal: not a git repository (or any of the parent directories): .git', 128) }],
    ]
    for (const [name, command, answers] of others) {
      test(`${name}: no comparison`, async ($, on) => {
        const made = engine(on, world({ ...UNSENT, ...answers }))
        await $.session.append(sent('call-1', command))
        await made.clock.settle()
        const ui = await $.ui.mount({ ...row('call-1', command), surface: 'terminal' })
        const text = said(await ui.drawn())
        expect(text).toContain('✓ gate at this merge: ready to merge')
        expect(text).not.toMatch(/folder/)
        await ui.unmount()
        expect(made.seen.map(argv => partOf(argv))).not.toContain('distance')
        expect(asks(made)).toBe(4)
      })
    }
  })

  test('a merge pinned to another head, or to none, says so', async ($, on) => {
    const made = engine(on, world())
    for (const [id, command, words] of [
      ['call-2', `gh pr merge 7 --match-head-commit ${OLD}`, /✗ gate at this merge: not ready[\s\S]*pinned to 9f8e7d6, another head/],
      ['call-3', 'gh pr merge 7 --squash', /✓ gate at this merge: ready to merge[\s\S]*not pinned to a head/],
      ['call-4', 'gh pr merge 7 --match-head-commit "$SHA"', /\? gate at this merge: not known[\s\S]*cannot be read/],
    ] as const) {
      await $.session.append(sent(id, command))
      await made.clock.settle()
      const ui = await $.ui.mount({ ...row(id, command), surface: 'terminal' })
      expect(said(await ui.drawn()), id).toMatch(words)
      await ui.unmount()
    }
  })

  test('what cannot be told is not known, never ready', async ($, on) => {
    const made = engine(on, world())
    const lines: [string, string, string | undefined, RegExp][] = [
      ['call-5', 'gh pr merge $PR', undefined, /\? gate not known: it names the pull request through the shell/],
      ['call-6', 'gh pr merge 7', 'agent-1', /\? gate not known: a subagent sent it/],
    ]
    for (const [id, command, agent, words] of lines) {
      await $.session.append(sent(id, command, agent))
      await made.clock.settle()
      for (const surface of SURFACES) {
        const ui = await $.ui.mount({ ...row(id, command), surface })
        expect(said(await ui.drawn()), id).toMatch(words)
        await ui.unmount()
      }
    }
    expect(made.seen).toEqual([])

    // A subagent that names the repository is read there.
    await $.session.append(sent('call-7', 'gh pr merge 7 -R octo/demo', 'agent-1'))
    await made.clock.settle()
    expect(made.seen.find(argv => argv[0] === 'gh')?.slice(0, 6)).toEqual(['gh', 'pr', 'view', '7', '--repo', 'github.com/octo/demo'])

    // A row from before the mod was loaded, and one whose read is refused.
    const old = await $.ui.mount({ ...row('call-8', 'gh pr merge 7'), surface: 'terminal' })
    expect(said(await old.drawn())).toContain('it was not read when this was sent')
    await old.unmount()
    made.world = world({ pull: failed('HTTP 502') })
    await $.session.append(sent('call-9', 'gh pr merge 7'))
    await made.clock.settle()
    const refused = await $.ui.mount({ ...row('call-9', 'gh pr merge 7'), surface: 'terminal' })
    expect(said(await refused.drawn())).toContain('? gate not known: HTTP 502')
    await refused.unmount()
  })

  test('every other row is left as it is', async ($, on) => {
    engine(on, world())
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...row('call-10', 'git status'), surface })
      expect(said(await ui.drawn())).not.toContain('gate')
      expect(await ui.keepsBeneath()).toBe(true)
      await ui.unmount()
    }
  })
})

describe('when it reads', () => {
  const pulls = (seen: string[][]): number => seen.filter(argv => partOf(argv) === 'pull').length

  test('at the start and on the timer, not after a turn, and runs nothing but its list', async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.settle()
    expect(pulls(made.seen)).toBe(1)
    await made.clock.advance(120_000)
    await $.turn.complete(TURN)
    await made.clock.settle()
    expect(pulls(made.seen)).toBe(1)
    await made.clock.advance(780_000)
    expect(pulls(made.seen)).toBe(2)
    expect(made.seen.every(argv => partOf(argv) !== null)).toBe(true)
  })

  test('never in a session with nobody at the prompt', async ($, on) => {
    const made = engine(on, world())
    await $.session.start({ ...START, surface: null, isInteractive: false })
    await $.turn.complete(TURN)
    await $.session.append(sent('call-0', 'gh pr merge 7'))
    await made.clock.advance(3_600_000)
    expect(made.seen).toEqual([])
  })

  test('with the timer off, only when asked', { options: { refreshSeconds: 0 } }, async ($, on) => {
    const made = engine(on, world())
    await $.session.start(START)
    await made.clock.advance(3_600_000)
    expect(pulls(made.seen)).toBe(1)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(said(await ui.drawn())).toContain('the last read is too old to go by')
    expect(said(await ui.drawn())).not.toContain('Ready to merge')
    await ui.press({ key: 'refresh' })
    expect(pulls(made.seen)).toBe(2)
    expect(said(await ui.drawn())).toContain('Ready to merge')
    await ui.unmount()
  })

  test('a slow read never replaces a newer one', async ($, on) => {
    const made = engine(on, world())
    let isFirst = true
    made.first = async argv => {
      if (partOf(argv) !== 'pull' || !isFirst) return undefined
      isFirst = false
      await made.clock.sleep(60_000)
      return json(pullJson({ number: 6, url: 'https://github.com/octo/demo/pull/6' }))
    }
    await $.session.start(START)
    await made.clock.settle()
    // Within ten seconds of the first question the pane waits for its answer; after that it asks again.
    await $.command.run(COMMAND)
    await made.clock.advance(9_000)
    expect(asks(made)).toBe(1)
    await made.clock.advance(6_000)
    await $.command.run(COMMAND)
    await made.clock.settle()
    await made.clock.advance(60_000)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(said(await ui.drawn())).toContain('#7 Retry a failed upload')
    await ui.unmount()
  })

  test('the options reach the drawing', { options: { jobs: 'build', reviewFamilies: 'people=bob' } }, async ($, on) => {
    const made = engine(on, world({ checks: json(checksJson([checkJson('build', 'success'), checkJson('nightly', 'failure')])) }))
    await $.session.start(START)
    await made.clock.settle()
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const text = said(await ui.drawn())
      expect(text).toContain('1 of 1 green')
      expect(text).toMatch(/nightly\s+ci, pull_request, not a gate/)
      expect(text).toMatch(/bob\s+people/)
      await ui.unmount()
    }
  })

  test('with a job named, a workflow still going is said everywhere, and nothing is ticked', { options: { jobs: 'build' } }, async ($, on) => {
    const going = runJson({ id: 901, check_suite_id: 51, workflow_id: 4, name: 'deploy check', status: 'waiting', conclusion: null })
    const made = engine(on, world({ runs: json(runsJson([runJson(), going])) }))
    await $.session.start(START)
    await made.clock.settle()
    await $.session.append(sent('call-1', 'gh pr merge 7'))
    await made.clock.settle()
    for (const surface of SURFACES) {
      const footer = await $.ui.mount({ ...FOOTER, surface })
      expect(said(await footer.drawn()), surface).toBe('focus & gate ? 1/1 green, 1 review')
      await footer.unmount()
      const ui = await $.ui.mount({ ...PANE, surface })
      const text = said(await ui.drawn())
      expect(text, surface).toMatch(/\? Not known\n.*the workflow deploy check has not finished \(waiting\)/)
      expect(text, surface).toContain('1 of 1 green')
      expect(text, surface).not.toContain('Ready to merge')
      await ui.unmount()
      const merge = await $.ui.mount({ ...row('call-1', 'gh pr merge 7'), surface })
      expect(said(await merge.drawn()), surface).toMatch(/\? gate at this merge: not known.*\? 1\/1 green[\s\S]*the workflow deploy check has not finished \(waiting\)/)
      await merge.unmount()
    }
  })
})
