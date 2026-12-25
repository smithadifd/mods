import { describe, expect, test } from 'claude-code/testing'

import type { Check, Review, WorkflowRun } from '../types'
import { known, parseChecks, parseLook, parseNamed, parsePull, parseRuns, parseStatuses, unknown } from '../hooks/github'
import { jobsOf, jobsPhrase, judge, mergeLine, movedOf, reviewsOf, segmentOf, toneOf } from '../hooks/judge'
import { optionsFrom } from '../hooks/options'
import { HEAD, MINE, NOW, NO_OPTIONS, OLD, checkJson, checksJson, evidence, pullJson, rollJson, runJson, runsJson } from './world'

function check(name: string, conclusion: string | null, over: Partial<Check> = {}): Check {
  return { name, app: 'github-actions', suite: 50, status: conclusion === null ? 'in_progress' : 'completed', conclusion, startedAt: '', completedAt: '', ...over }
}

function run(over: Partial<WorkflowRun> = {}): WorkflowRun {
  return { id: 900, suite: 50, workflow: 3, name: 'ci', event: 'pull_request', status: 'completed', conclusion: 'success', ...over }
}

function given(by: string, state: Review['state'], head: string | null, at: string): Review {
  return { by, state, head, at }
}

const texts = (reasons: readonly { text: string }[]): string => reasons.map(one => one.text).join(' | ')

describe('jobs', () => {
  test('success is the only green; every other conclusion GitHub documents has its own word', () => {
    const words: [string | null, string, string][] = [
      ['success', 'green', 'passed'],
      ['failure', 'red', 'failed'],
      ['timed_out', 'red', 'timed out'],
      ['action_required', 'red', 'needs action'],
      ['startup_failure', 'red', 'did not start'],
      ['error', 'red', 'error'],
      ['cancelled', 'other', 'cancelled'],
      ['skipped', 'other', 'skipped'],
      ['neutral', 'other', 'neutral'],
      ['stale', 'other', 'stale'],
      [null, 'unknown', 'not known'],
      ['SUCCESS', 'unknown', 'not known'],
      ['success ', 'unknown', 'not known'],
      ['a_new_word', 'unknown', 'not known'],
      ['constructor', 'unknown', 'not known'],
    ]
    for (const [conclusion, tone, word] of words) {
      expect(toneOf('completed', conclusion), String(conclusion)).toEqual({ tone, word })
      const judged = judge(evidence({ checks: known([check('build', 'success'), check('lint', conclusion)]) }), NO_OPTIONS)
      expect(judged.jobs.known && judged.jobs.value.green, String(conclusion)).toBe(tone === 'green' ? 2 : 1)
      expect(judged.standing, String(conclusion)).toBe(tone === 'green' ? 'ready' : 'not-ready')
    }
  })

  test('a job that has not finished is waiting, whatever conclusion it carries', () => {
    for (const status of ['queued', 'in_progress', 'waiting', 'requested', 'pending']) expect(toneOf(status, 'success').tone, status).toBe('waiting')
    expect(toneOf('a_new_status', 'success').tone).toBe('unknown')
  })

  test('nothing run on the head is not known, and names the older head the last run was for', () => {
    const none = { checks: known([]), statuses: known([]), runs: known([]) }
    const bare = judge(evidence(none), NO_OPTIONS)
    expect(bare.standing).toBe('not-known')
    expect(bare.jobs).toEqual({ known: false, why: 'nothing has run on this head' })
    expect(jobsOf(evidence({ ...none, lastRunHead: OLD }), NO_OPTIONS)).toEqual({ known: false, why: "nothing has run on this head; the branch's last run was for 9f8e7d6" })
  })

  test('any one of the three reads refused leaves the jobs not known', () => {
    for (const part of ['checks', 'statuses', 'runs'] as const) {
      const judged = judge(evidence({ [part]: unknown('HTTP 403') }), NO_OPTIONS)
      expect(judged.jobs, part).toEqual({ known: false, why: 'HTTP 403' })
      expect(judged.standing, part).toBe('not-known')
    }
  })

  test('a run still going, or waiting for approval, is not green though every job it lists is', () => {
    const going = jobsOf(evidence({ runs: known([run({ status: 'in_progress', conclusion: null })]) }), NO_OPTIONS)
    expect(jobsPhrase(going)).toBe('… 1/2 green')
    const held = jobsOf(evidence({ runs: known([run(), run({ id: 901, suite: 51, workflow: 4, name: 'deploy check', conclusion: 'action_required' })]) }), NO_OPTIONS)
    expect(jobsPhrase(held)).toBe('✗ 1/2 green')
    expect(held.known && held.value.rows[0]?.name).toBe('deploy check (the run itself)')
    const empty = jobsOf(evidence({ runs: known([run(), run({ id: 901, suite: 51, workflow: 4, name: 'docs' })]) }), NO_OPTIONS)
    expect(jobsPhrase(empty)).toBe('? 1/2 green')
  })

  test('a workflow that ran again for the same event is judged by its newest run, and the older one is counted', () => {
    const rerun = evidence({
      checks: known([check('build', 'cancelled'), check('build', 'success', { suite: 60 })]),
      runs: known([run({ conclusion: 'cancelled' }), run({ id: 950, suite: 60 })]),
    })
    const jobs = jobsOf(rerun, NO_OPTIONS)
    expect(jobsPhrase(jobs)).toBe('✓ 1/1 green')
    expect(jobs.known && jobs.value.earlierRuns).toBe(1)

    const worse = evidence({
      checks: known([check('build', 'success'), check('build', 'failure', { suite: 60 })]),
      runs: known([run({ id: 950, suite: 60, conclusion: 'failure' }), run()]),
    })
    expect(jobsPhrase(jobsOf(worse, NO_OPTIONS))).toBe('✗ 0/1 green')

    // Another event tests another tree, so neither run stands for the other.
    const both = evidence({
      checks: known([check('build', 'failure'), check('build', 'success', { suite: 60 })]),
      runs: known([run({ event: 'push', conclusion: 'failure' }), run({ id: 950, suite: 60 })]),
    })
    expect(jobsPhrase(jobsOf(both, NO_OPTIONS))).toBe('✗ 1/2 green')
  })

  test('with jobs named, only those gate; one that never ran is not green', () => {
    const options = optionsFrom({ jobs: 'build; test (22, linux)' })
    const some = evidence({ checks: known([check('build', 'success'), check('test (22, linux)', 'success'), check('nightly', 'failure')]), runs: known([run({ conclusion: 'failure' })]) })
    const jobs = jobsOf(some, options)
    expect(jobsPhrase(jobs)).toBe('✓ 2/2 green')
    expect(jobs.known && jobs.value.rows.map(row => [row.name, row.isGate])).toEqual([
      ['build', true],
      ['test (22, linux)', true],
      ['nightly', false],
    ])
    const missing = judge(evidence(), options)
    expect(missing.standing).toBe('not-ready')
    expect(texts(missing.reasons)).toContain('1 of 2 jobs not green: test (22, linux) not seen')
  })

  describe('with jobs named and all of them green', () => {
    const options = optionsFrom({ jobs: 'build' })
    const other = (over: Partial<WorkflowRun>, checks: Check[] = []): ReturnType<typeof evidence> =>
      evidence({ checks: known([check('build', 'success'), ...checks]), runs: known([run(), run({ id: 901, suite: 51, workflow: 4, name: 'deploy check', ...over })]) })
    /** Not known, by the one reason that names the workflow; the named job is still counted as the green it is. */
    const isOpen = (one: ReturnType<typeof evidence>, words: string, name: string): void => {
      const judged = judge(one, options)
      expect(judged.standing, name).toBe('not-known')
      expect(judged.reasons, name).toEqual([{ kind: 'unknown', text: `the workflow deploy check ${words}` }])
      expect(judged.jobs, name).toMatchObject({ known: true, value: { total: 1, green: 1 } })
      expect(jobsPhrase(judged.jobs), name).toBe('? 1/1 green')
    }

    test('a workflow that has not finished leaves the gate not known, whatever it lists', () => {
      const words: [string, string][] = [
        ['queued', 'queued'],
        ['in_progress', 'running'],
        ['waiting', 'waiting'],
        ['requested', 'requested'],
        ['pending', 'pending'],
        ['a_new_status', 'not known'],
      ]
      for (const [status, word] of words) {
        const said = `has not finished (${word}) and may still start a job that gates`
        isOpen(other({ status, conclusion: null }), said, status)
        isOpen(other({ status, conclusion: null }, [check('nightly', 'success', { suite: 51 })]), said, `${status}, one job passed`)
        isOpen(other({ status, conclusion: null }, [check('nightly', null, { suite: 51 })]), said, `${status}, one job going`)
      }
      // The same holds for the workflow that lists the named job itself.
      const own = judge(evidence({ runs: known([run({ status: 'in_progress', conclusion: null })]) }), options)
      expect(own.standing).toBe('not-known')
      expect(texts(own.reasons)).toContain('the workflow ci has not finished')
    })

    test('one that ended without passing and lists no job, at start-up or for want of an approval, does so too', () => {
      const words: [string | null, string][] = [
        ['startup_failure', 'did not start'],
        ['action_required', 'needs action'],
        ['failure', 'failed'],
        ['timed_out', 'timed out'],
        ['cancelled', 'cancelled'],
        ['skipped', 'skipped'],
        ['neutral', 'neutral'],
        ['stale', 'stale'],
        ['a_new_word', 'not known'],
        [null, 'not known'],
      ]
      for (const [conclusion, word] of words) isOpen(other({ conclusion }), `ended without listing a job (${word})`, String(conclusion))
      isOpen(other({ conclusion: 'startup_failure', suite: null }), 'ended without listing a job (did not start)', 'a run with no suite')
    })

    test('one that finished changes nothing, though a job that is not named failed in it', () => {
      const isReady = (one: ReturnType<typeof evidence>, name: string): void => {
        const judged = judge(one, options)
        expect([judged.standing, texts(judged.reasons), jobsPhrase(judged.jobs)], name).toEqual(['ready', '', '✓ 1/1 green'])
      }
      isReady(other({ conclusion: 'failure' }, [check('nightly', 'failure', { suite: 51 })]), 'a red job')
      isReady(other({ conclusion: 'cancelled' }, [check('nightly', 'cancelled', { suite: 51 })]), 'a cancelled job')
      isReady(other({}, [check('nightly', 'success', { suite: 51 })]), 'a green job')
      isReady(other({}), 'it passed')
      // An earlier run of a workflow that ran again since is not looked at.
      isReady(evidence({ runs: known([run({ id: 800, suite: 40, conclusion: 'startup_failure' }), run()]) }), 'an earlier run')
    })

    test('a named job that is not green still shuts the gate, and is all that is counted', () => {
      const one = other({ status: 'in_progress', conclusion: null })
      const judged = judge({ ...one, checks: known([check('build', 'failure')]) }, options)
      expect(judged.standing).toBe('not-ready')
      expect(jobsPhrase(judged.jobs)).toBe('✗ 0/1 green')
      expect(texts(judged.reasons)).toContain('1 of 1 job not green: build failed')
    })
  })
})

describe('reviews', () => {
  test('an approval counts on the head it was given for, and a later comment does not undo it', () => {
    const rows = reviewsOf(
      evidence({}, { reviews: known([given('bob', 'approved', HEAD, '2026-01-10T10:00:00Z'), given('Bob', 'commented', HEAD, '2026-01-10T11:00:00Z'), given('carol', 'pending', HEAD, '')]) }).pull,
      NO_OPTIONS,
    )
    expect(rows.known && rows.value.map(row => [row.by, row.state, row.isOnHead])).toEqual([['bob', 'approved', true]])
    const older = judge(evidence({}, { reviews: known([given('bob', 'approved', OLD, '2026-01-10T10:00:00Z')]) }), NO_OPTIONS)
    expect(older.standing).toBe('not-ready')
    expect(texts(older.reasons)).toContain('nobody has approved this head')
    const lost = judge(evidence({}, { reviews: known([given('bob', 'approved', null, '2026-01-10T10:00:00Z')]) }), NO_OPTIONS)
    expect(lost.standing).toBe('not-ready')
    expect(lost.moved).toBe(null)
  })

  test('changes asked for shut the gate until the same reviewer approves or it is dismissed', () => {
    const asked = given('carol', 'changes', HEAD, '2026-01-10T10:00:00Z')
    const bob = given('bob', 'approved', HEAD, '2026-01-10T10:30:00Z')
    const standing = (reviews: Review[]): string => judge(evidence({}, { reviews: known(reviews) }), NO_OPTIONS).standing
    expect(standing([asked, bob])).toBe('not-ready')
    expect(standing([asked, bob, given('carol', 'approved', HEAD, '2026-01-10T11:00:00Z')])).toBe('ready')
    expect(standing([given('carol', 'dismissed', HEAD, '2026-01-10T10:00:00Z'), bob])).toBe('ready')
    expect(standing([given('carol', 'dismissed', HEAD, '2026-01-10T10:00:00Z')])).toBe('not-ready')
    expect(standing([bob, given('dan', 'unknown', HEAD, '2026-01-10T11:00:00Z')])).toBe('not-known')
  })

  test('each named family must approve the head', () => {
    const options = optionsFrom({ reviewFamilies: 'people=@Bob+carol; bots=check-bot[bot]' })
    expect(options.families).toEqual([
      { label: 'people', members: ['bob', 'carol'] },
      { label: 'bots', members: ['check-bot'] },
    ])
    const one = judge(evidence(), options)
    expect(one.standing).toBe('not-ready')
    expect(texts(one.reasons)).toBe('no approval of this head from bots')
    const other = judge(evidence({}, { reviews: known([given('check-bot[bot]', 'approved', HEAD, '2026-01-10T11:00:00Z')]) }), options)
    expect(other.standing).toBe('not-ready')
    expect(texts(other.reasons)).toBe('no approval of this head from people')
    const both = judge(
      evidence({}, { reviews: known([given('bob', 'approved', HEAD, '2026-01-10T10:00:00Z'), given('check-bot[bot]', 'approved', HEAD, '2026-01-10T11:00:00Z')]) }),
      options,
    )
    expect(both.standing).toBe('ready')
    expect(both.reviews.known && both.reviews.value.map(row => row.family)).toEqual(['bots', 'people'])
  })

  test('an entry of the families option that cannot be read is named, and nothing is ready while it stands', () => {
    for (const entry of ['people', '=bob', 'people=', 'people=bob smith', 'people=bob; people=carol']) {
      const options = optionsFrom({ reviewFamilies: entry })
      expect(options.problems.length, entry).toBe(1)
      expect(judge(evidence(), options).standing, entry).not.toBe('ready')
    }
  })

  test('the head moved when the last review was given on another commit', () => {
    const moved = (reviews: Review[], over = {}): ReturnType<typeof movedOf> => movedOf(evidence({}, { reviews: known(reviews), ...over }).pull)
    const old = given('bob', 'approved', OLD, '2026-01-10T10:00:00Z')
    expect(moved([old])).toMatchObject({ by: 'bob', from: OLD, to: HEAD })
    expect(moved([old, given('carol', 'commented', HEAD, '2026-01-10T11:00:00Z')])).toBe(null)
    // The author's own answer on the new head is no review of it; where only the author reviews, it is.
    expect(moved([old, given('alice', 'commented', HEAD, '2026-01-10T11:00:00Z')])).toMatchObject({ by: 'bob' })
    expect(moved([given('alice', 'commented', OLD, '2026-01-10T11:00:00Z')])).toMatchObject({ by: 'alice' })
    expect(moved([given('bob', 'dismissed', OLD, '2026-01-10T10:00:00Z')])).toBe(null)
    expect(moved([old], { state: 'merged' })).toBe(null)
    expect(moved([])).toBe(null)
  })
})

describe('ready', () => {
  test('takes every part known and good; any one part shuts it or leaves it not known', () => {
    expect(judge(evidence(), NO_OPTIONS)).toMatchObject({ standing: 'ready', reasons: [] })
    const cases: [string, ReturnType<typeof evidence>, string, string][] = [
      ['draft', evidence({}, { isDraft: true, mergeState: 'DRAFT' }), 'not-ready', 'still a draft'],
      ['closed', evidence({}, { state: 'closed' }), 'not-ready', 'is closed'],
      ['merged', evidence({}, { state: 'merged', mergeState: 'UNKNOWN' }), 'not-known', 'already merged when it was read'],
      ['local ahead', evidence({ local: { head: MINE, branch: 'feature/retry', ahead: 2, behind: 0 } }), 'not-ready', '2 commits in this folder are not on the pull request'],
      ['not fetched', evidence({ local: { head: MINE, branch: 'feature/retry', ahead: null, behind: null } }), 'not-known', 'cannot compare'],
      ['reviews refused', evidence({}, { reviews: unknown('no list') }), 'not-known', 'reviews not known: no list'],
      ['blocked', evidence({}, { mergeState: 'BLOCKED' }), 'not-ready', 'branch rules'],
      ['behind its base', evidence({}, { mergeState: 'BEHIND' }), 'not-ready', 'behind its base'],
      ['conflict', evidence({}, { mergeState: 'DIRTY' }), 'not-ready', 'conflict'],
      ['github undecided', evidence({}, { mergeState: 'UNKNOWN' }), 'not-known', 'has not said'],
      ['github silent', evidence({}, { mergeState: '' }), 'not-known', 'has not said'],
      ['draft word alone', evidence({}, { mergeState: 'DRAFT' }), 'not-known', 'has not said'],
    ]
    for (const [name, one, standing, text] of cases) {
      const judged = judge(one, NO_OPTIONS)
      expect(judged.standing, name).toBe(standing)
      expect(texts(judged.reasons), name).toContain(text)
    }
    // The folder only lacks commits the pull request has: worth saying, and no reason to wait.
    const behind = judge(evidence({ local: { head: OLD, branch: 'feature/retry', ahead: 0, behind: 1 } }), NO_OPTIONS)
    expect(behind.standing).toBe('ready')
    expect(texts(behind.reasons)).toBe('the pull request has 1 commit this folder lacks')
  })

  test('the merge line is pinned to the head that was read', () => {
    expect(mergeLine(evidence().pull)).toBe(`gh pr merge 7 --repo octo/demo --match-head-commit ${HEAD}`)
    expect(mergeLine(evidence({}, { ref: { host: 'git.example.com', owner: 'octo', repo: 'demo', number: 7 } }).pull)).toContain('--repo git.example.com/octo/demo ')
  })

  test('a reading that is too old is not drawn as current', () => {
    const read = { at: NOW, reading: { kind: 'pull' as const, evidence: evidence() } }
    // Its age is said once it is older than the interval for running checks, and three slow intervals end it.
    expect(segmentOf(read, NO_OPTIONS, NOW + 120_000)).toBe('gate ✓ 1/1 green, 1 review')
    expect(segmentOf(read, NO_OPTIONS, NOW + 180_000)).toBe('gate ✓ 1/1 green, 1 review, read 3m ago')
    expect(segmentOf(read, NO_OPTIONS, NOW + 45 * 60_000)).toBe('gate ✓ 1/1 green, 1 review, read 45m ago')
    expect(segmentOf(read, NO_OPTIONS, NOW + 45 * 60_000 + 1)).toBe('gate ? last read too long ago')
    const quicker = optionsFrom({ refreshSeconds: 300, runningSeconds: 60 })
    expect(segmentOf(read, quicker, NOW + 61_000)).toBe('gate ✓ 1/1 green, 1 review, read 1m ago')
    expect(segmentOf(read, quicker, NOW + 15 * 60_000 + 1)).toBe('gate ? last read too long ago')
    expect(segmentOf(read, optionsFrom({ refreshSeconds: 0, runningSeconds: 0 }), NOW + 45 * 60_000 + 1)).toBe('gate ? last read too long ago')
  })

  test('the intervals are held to their least, and 0 turns each off', () => {
    const slow = (refreshSeconds: unknown): number => optionsFrom({ refreshSeconds }).slowMs
    expect([slow(undefined), slow(1800), slow(1), slow(0), slow(-5), slow('x')]).toEqual([900_000, 1_800_000, 300_000, 0, 0, 900_000])
    const running = (runningSeconds: unknown): number => optionsFrom({ runningSeconds }).runningMs
    expect([running(undefined), running(300), running(1), running(0), running(-5), running('x')]).toEqual([120_000, 300_000, 60_000, 0, 0, 120_000])
  })
})

describe('what comes back from GitHub', () => {
  test('a row for any other commit makes the whole answer unknown', () => {
    expect(parseChecks(checksJson([checkJson('build', 'success')]), HEAD).known).toBe(true)
    expect(parseChecks(checksJson([checkJson('build', 'success'), checkJson('test', 'success', { head_sha: OLD })]), HEAD).known).toBe(false)
    expect(parseRuns(runsJson([runJson()]), HEAD).known).toBe(true)
    expect(parseRuns(runsJson([runJson({ head_sha: OLD })]), HEAD).known).toBe(false)
    const status = { context: 'ci/build', state: 'success' }
    expect(parseStatuses({ sha: HEAD, total_count: 1, statuses: [status] }, HEAD).known).toBe(true)
    expect(parseStatuses({ sha: OLD, total_count: 1, statuses: [status] }, HEAD).known).toBe(false)
  })

  test('commit statuses are jobs too, and a pending one is waiting', () => {
    const page = parseStatuses({ sha: HEAD, total_count: 3, statuses: [{ context: 'a', state: 'success' }, { context: 'b', state: 'pending' }, { context: 'c', state: 'error' }] }, HEAD)
    expect(page.known && page.value.rows.map(row => toneOf(row.status, row.conclusion).tone)).toEqual(['green', 'waiting', 'red'])
  })

  test('a pull request missing anything the gate rests on is unknown', () => {
    expect(parsePull(pullJson()).known).toBe(true)
    for (const [field, value] of [
      ['isDraft', undefined],
      ['headRefOid', '1a2b3c4'],
      ['state', 'HALF_OPEN'],
      ['url', 'https://github.com/octo/demo/pull/8'],
      ['url', 'http://github.com/octo/demo/pull/7'],
      ['number', '7'],
    ] as const) {
      expect(parsePull(pullJson({ [field]: value })).known, `${field} ${String(value)}`).toBe(false)
    }
    const odd = parsePull(pullJson({ reviews: undefined }))
    expect(odd.known && odd.value.reviews.known).toBe(false)

    // Asked for by name, it also has to say whether its branch is in a fork.
    const isFork = (isCrossRepository: unknown): boolean | null => {
      const named = parseNamed(pullJson({ isCrossRepository }))
      return named.known ? named.value.isFork : null
    }
    expect([isFork(true), isFork(false), isFork(undefined), isFork(null), isFork('false'), isFork(0)]).toEqual([true, false, null, null, null, null])
    expect(parseNamed(pullJson({ headRefOid: '1a2b3c4' })).known).toBe(false)
  })

  test('the short list of checks says whether one is running, and one odd entry makes the whole answer unknown', () => {
    const look = (statusCheckRollup: unknown): ReturnType<typeof parseLook> => parseLook(pullJson({ statusCheckRollup }))
    const isRunning = (list: unknown): boolean | null => {
      const answer = look(list)
      return answer.known ? answer.value.summary.isRunning : null
    }
    const status = { __typename: 'StatusContext', context: 'ci/build', state: 'SUCCESS', targetUrl: '', startedAt: '2026-01-10T11:30:00Z' }
    expect(isRunning(null)).toBe(false)
    expect(isRunning([])).toBe(false)
    expect(isRunning([rollJson('build', 'SUCCESS'), status])).toBe(false)
    expect(isRunning([rollJson('build', 'SUCCESS'), rollJson('test', '')])).toBe(true)
    expect(isRunning([status, { ...status, context: 'ci/test', state: 'PENDING' }])).toBe(true)
    for (const odd of [undefined, 'SUCCESS', {}, [null], [rollJson('build', 'SUCCESS'), { __typename: 'Other', name: 'x' }], [rollJson('', 'SUCCESS')], [rollJson('build', 'SUCCESS', { status: undefined })], [{ ...status, state: 7 }]]) {
      expect(isRunning(odd), JSON.stringify(odd) ?? 'none').toBe(null)
    }
    const row = look([rollJson('build', 'SUCCESS')])
    expect(row.known && row.value.summary.rows[0]).toMatchObject({ name: 'build', run: 900, status: 'completed', conclusion: 'success' })
  })

  test("a name is drawn on one line, without another's control characters", () => {
    const page = parseChecks(checksJson([checkJson('build\u001b[2J\nall\u202egreen', 'success')]), HEAD)
    expect(page.known && page.value.rows[0]?.name).toBe('build [2J all green')
  })
})
