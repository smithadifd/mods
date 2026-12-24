import { describe, expect, test } from 'claude-code/testing'

import { parseMerge } from '../hooks/merge'
import { HEAD, OLD } from './world'

const HERE = { selector: { kind: 'current' }, repo: null }
const SEVEN = { selector: { kind: 'number', number: 7 }, repo: null }
const DEMO = { host: 'github.com', owner: 'octo', repo: 'demo' }

describe('what a merge command names', () => {
  test('each form gh takes is read', () => {
    const forms: [string, object, string | null][] = [
      ['gh pr merge', HERE, null],
      ['gh pr merge --squash', HERE, null],
      ['gh pr merge 7 --squash --delete-branch', SEVEN, null],
      ["gh pr merge '#7' -sd", SEVEN, null],
      ['gh pr merge feature/retry -m', { selector: { kind: 'branch', branch: 'feature/retry' }, repo: null }, null],
      ['gh pr merge 7 -R octo/demo -s', { ...SEVEN, repo: DEMO }, null],
      ['gh pr merge 7 --repo=git.example.com/octo/demo', { ...SEVEN, repo: { ...DEMO, host: 'git.example.com' } }, null],
      ['gh pr -R octo/demo merge 7', { ...SEVEN, repo: DEMO }, null],
      ['gh pr merge https://github.com/octo/demo/pull/7 --squash', { ...SEVEN, repo: DEMO }, null],
      [`gh pr merge 7 --match-head-commit ${HEAD}`, SEVEN, HEAD],
      [`gh pr merge 7 --match-head-commit=${OLD} --auto`, SEVEN, OLD],
      ['gh pr merge 7 --match-head-commit "$SHA"', SEVEN, 'unread'],
      ['gh pr merge 7 --match-head-commit 1a2b3c4', SEVEN, 'unread'],
      ['gh pr merge 7 --subject "one; two" --body "costs $5 && more"', SEVEN, null],
      ['git fetch && gh pr merge 7 --squash 2>&1 | tail -3', SEVEN, null],
      ['if gh pr merge 7; then echo done; fi', SEVEN, null],
      ['GH_PAGER= gh pr merge 7', SEVEN, null],
      ['gh pr merge \\\n  7 \\\n  --squash # the retry fix', SEVEN, null],
      ['cd ../other && gh pr merge 7 -R octo/demo', { ...SEVEN, repo: DEMO }, null],
    ]
    for (const [command, target, pin] of forms) expect(parseMerge(command), command).toEqual({ kind: 'target', target, pin })
  })

  test('a command that merges nothing is no merge', () => {
    for (const command of [
      'gh pr view 7',
      'git merge main',
      'echo gh pr merge 7',
      'echo "gh pr merge 7"',
      "git commit -m 'gh pr merge 7'",
      'gh pr merge --help',
      'gh pr merge 7 --disable-auto',
      'gh issue list --search merge',
      '# gh pr merge 7',
      'gh pr create --title "merge gh things"',
      'grep "$(cat list)" merge-gh.txt',
      '',
    ]) {
      expect(parseMerge(command), command).toBe(null)
    }
  })

  test('a merge whose pull request cannot be told says so, by name', () => {
    const odd: [string, string][] = [
      ['gh pr merge $PR --squash', 'through the shell'],
      ['gh pr merge "$PR"', 'through the shell'],
      ['gh pr merge 7 -R "$REPO"', 'through the shell'],
      ['gh pr merge $(gh pr list -q .number)', 'shell syntax'],
      ['gh pr merge `cat pr.txt`', 'shell syntax'],
      ['gh pr merge 7 --body-file - <<EOF\ntext\nEOF', 'shell syntax'],
      ['(gh pr merge 7)', 'shell syntax'],
      ['cd ../other && gh pr merge 7', 'changes folder'],
      ['export GH_REPO=octo/other; gh pr merge 7', 'changes folder'],
      ['GH_REPO=octo/other gh pr merge 7', 'changes folder'],
      ['gh pr merge 7; gh pr merge 8', 'more than one merge'],
      ['gh pr merge 7 8', 'more than one pull request'],
      ['gh pr merge 7 --force', 'a flag this mod does not know'],
      ['gh pr merge 7 -Rocto/demo', 'a flag this mod does not know'],
      ['gh pr merge 7 -R octo', 'a repository this mod cannot read'],
      ['gh pr merge -R octo/demo', 'no pull request'],
      ['gh pr merge 7 --subject', 'has no value'],
      ['gh pr merge octo:feature', 'a form this mod does not read'],
    ]
    for (const [command, why] of odd) {
      const merge = parseMerge(command)
      expect(merge?.kind, command).toBe('unreadable')
      expect(merge?.kind === 'unreadable' ? merge.why : '', command).toContain(why)
    }
  })
})
