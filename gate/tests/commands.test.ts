import { describe, expect, test } from 'claude-code/testing'

import { READS, argvFor, isBranch } from '../hooks/commands'
import type { ReadName, Slots } from '../hooks/commands'
import { HEAD, OLD } from './world'

const FIELDS = 'author,baseRefName,headRefName,headRefOid,isDraft,mergeStateStatus,number,reviews,state,title,url'
/** Where a pull request is asked for by name, GitHub also says whether its branch is in a fork. */
const NAMED = `${FIELDS},isCrossRepository`
const GOOD: Slots = { host: 'github.com', owner: 'octo', repo: 'demo', branch: 'feature/retry', number: '7', sha: HEAD, theirs: OLD, ours: HEAD, page: '1' }
const GET = ['gh', 'api', '--method', 'GET', '--hostname', 'github.com']

/** The whole list, spelled out a second time: a read added or changed in the code has to be added here too. */
const LIST: Record<ReadName, string[]> = {
  head: ['git', 'rev-parse', '--verify', 'HEAD^{commit}'],
  branch: ['git', 'branch', '--show-current'],
  distance: ['git', 'rev-list', '--left-right', '--count', `${OLD}...${HEAD}`, '--'],
  sent: ['git', 'for-each-ref', '--format=%(objectname)', 'refs/remotes/*/feature/retry'],
  remotes: ['git', 'config', '--get-regexp', '^remote[.].*[.](url|gh-resolved)$'],
  pull: ['gh', 'pr', 'view', '--json', `${FIELDS},statusCheckRollup`],
  pullByNumber: ['gh', 'pr', 'view', '7', '--json', NAMED],
  pullByBranch: ['gh', 'pr', 'view', 'feature/retry', '--json', NAMED],
  pullByNumberIn: ['gh', 'pr', 'view', '7', '--repo', 'github.com/octo/demo', '--json', NAMED],
  pullByBranchIn: ['gh', 'pr', 'view', 'feature/retry', '--repo', 'github.com/octo/demo', '--json', NAMED],
  checks: [...GET, `repos/octo/demo/commits/${HEAD}/check-runs?filter=latest&per_page=100&page=1`],
  statuses: [...GET, `repos/octo/demo/commits/${HEAD}/status?per_page=100&page=1`],
  runs: [...GET, `repos/octo/demo/actions/runs?head_sha=${HEAD}&per_page=100&page=1`],
  lastRun: [...GET, 'repos/octo/demo/actions/runs?branch=feature%2Fretry&per_page=1'],
  limits: [...GET, 'rate_limit'],
}

const NAMES = Object.keys(READS) as ReadName[]

describe('a write cannot be built', () => {
  test('the commands are this list and no other', () => {
    expect([...NAMES].sort()).toEqual(Object.keys(LIST).sort())
    for (const name of NAMES) expect(argvFor(name, GOOD), name).toEqual(LIST[name])
  })

  test('every command on the list reads', () => {
    for (const name of NAMES) {
      const argv = argvFor(name, GOOD)
      const verb = argv.slice(0, 3).join(' ')
      expect(['git rev-parse --verify', 'git branch --show-current', 'git rev-list --left-right', 'git for-each-ref --format=%(objectname)', 'git config --get-regexp', 'gh pr view', 'gh api --method'], name).toContain(verb)
      // `gh api` turns into a write with another method, a field or a body.
      if (argv[1] === 'api') expect(argv.slice(2, 4), name).toEqual(['--method', 'GET'])
      for (const flag of ['-X', '-f', '-F', '--field', '--raw-field', '--input', '--web', '-w', '-d', '-D', '-m', '-M']) expect(argv, name).not.toContain(flag)
    }
  })

  test('a name that is not on the list is refused', () => {
    for (const name of ['merge', 'pr merge', 'constructor', 'toString', '__proto__', '']) {
      expect(() => argvFor(name as ReadName, GOOD), name).toThrow('is not a read this mod knows')
    }
  })

  test('a value that could change the command is refused, in every place it could go', () => {
    const hostile: Record<keyof Slots, string[]> = {
      host: ['', '-X', 'github', 'github.com/x', 'github.com --method', 'github.com:443', 'a..b'],
      owner: ['', '-X', '..', 'octo/demo', 'octo demo', '{owner}', 'octo?x=1'],
      repo: ['', '-X', '.', '..', 'demo/merge', 'demo merge', 'demo#x', 'demo?x=1'],
      branch: ['', '-d', '--web', 'a b', 'a..b', 'a\nb', 'a:b', 'a~1', 'a@{1}', '/a', 'a/', 'a//b', '.a', 'a.lock', 'a*', '{branch}', '@'],
      number: ['', '0', '-1', '7 --admin', '7;id', '07', '1.5', '#7'],
      sha: ['', 'HEAD', HEAD.slice(0, 39), HEAD.toUpperCase(), `${HEAD}/merge`, `-${HEAD.slice(1)}`],
      theirs: ['', 'main', `${HEAD}^`],
      ours: ['', 'HEAD', '--all'],
      page: ['', '0', '11', '1&x=1'],
    }
    for (const [slot, values] of Object.entries(hostile)) {
      const users = NAMES.filter(name => READS[name].some(word => word.includes(`{${slot}}`)))
      expect(users.length, slot).toBeGreaterThan(0)
      for (const name of users) {
        for (const value of values) expect(() => argvFor(name, { ...GOOD, [slot]: value }), `${name} ${slot}=${value}`).toThrow('is not one this mod will put in a command')
      }
    }
  })

  test('a missing value is refused, never left as a gap', () => {
    expect(() => argvFor('checks', { host: 'github.com', owner: 'octo', repo: 'demo', page: '1' })).toThrow('the sha is not one')
    expect(() => argvFor('pullByNumber')).toThrow('the number is not one')
  })

  test('ordinary branch names pass, and are spelled out in an address', () => {
    for (const name of ['main', 'feature/retry', 'fix-12', 'user.name/x_y', 'été', 'a#b', 'a&b']) expect(isBranch(name), name).toBe(true)
    expect(argvFor('lastRun', { ...GOOD, branch: 'a&per_page=9#b' }).at(-1)).toBe('repos/octo/demo/actions/runs?branch=a%26per_page%3D9%23b&per_page=1')
  })
})
