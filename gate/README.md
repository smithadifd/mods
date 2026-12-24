# gate

A Claude Code mod that shows whether the current branch's pull request can be merged, and what that rests on. A green tick on a pull request page can belong to an earlier commit, or cover a job that was skipped. This mod reads every job, review and run for the one commit that would be merged, and says so when it cannot tell.

It reads through `git` and `gh`, and never merges, comments, fetches or changes anything.

## Install

At the prompt of a terminal session:

```
/plugin install gate --marketplace smithadifd/mods
```

To run it from a clone, start a session with `claude --plugin-dir ./gate`. It needs `git` 2.22 or newer and [`gh`](https://cli.github.com), signed in with `gh auth login`.

## What it draws

**A status segment**, in the row under the prompt, while the branch has an open pull request:

```
gate ✓ 6/6 green, 2 reviews
gate ○ 4/6 green, 2 skipped, review outdated
gate ? jobs not known
```

The mark is the worst of the jobs: `✗` one failed, `?` one is not known, `…` one is still going, `○` one ended without passing (skipped, cancelled, neutral or stale), `✓` every one passed. The segment adds `draft`, and `2 unpushed` when your folder has commits the pull request lacks. With no repository, branch, remote or pull request it draws nothing.

**A band above the prompt**, only when the head has moved since the last review, with a Hide button. It goes away when the new head is reviewed, and comes back if the head moves again. The author's own replies do not count as a review, unless the author is the only reviewer.

**A pane**, on `/gate`:

- the verdict: `Ready to merge`, `Not ready` or `Not known`, with every reason under it;
- each job's conclusion on the exact head, with its workflow and how long it took;
- each reviewer, what they said, and on which commit;
- your folder's commit against the pull request's, with the commits that are not on it yet;
- the merge line, pinned to the head that was read: `gh pr merge 7 --repo octo/demo --match-head-commit <commit>`. Copy it with `c`. The mod never runs it, and it names no merge method, so `gh` asks you for one.

**Two lines under a `gh pr merge` command** in the transcript: the gate as it stood when the command was sent. They stay as they were, whatever happens to the pull request later. The mod reads the pull request the command names. When it cannot tell which one that is (a shell variable, a `cd` first, two merges in one command), it says the gate is not known.

## When it says ready

Every one of these has to be known and good:

- the pull request is open and not a draft;
- every job that gates has concluded `success` on the head, and every workflow run on that head has finished. Skipped, cancelled and neutral are not green;
- someone has approved that head. With review families set, someone from each family has;
- nobody's request for changes still stands, and the head has not moved since the last review;
- your folder has no commits that the pull request lacks;
- GitHub itself reports no conflict and no unmet branch rule.

Anything that could not be read makes it `Not known`, never ready: no run on the head, a refused read, an answer that is cut short or is for another commit, or a conclusion the mod has not heard of.

When a workflow ran more than once on the same head for the same event, the newest run counts and the pane says how many were left out.

## Options

| Option | Default | What it is |
| --- | --- | --- |
| `jobs` | empty | The names of the jobs that must be green, separated by semicolons: `build; test (22)`. The names are the ones the pane shows. Empty counts every job on the head. A named job that has not run is not green; the others are still listed. |
| `reviewFamilies` | empty | Labels for groups of reviewers by login: `people=alice+bob; bots=review-bot`. Each group must approve the head. Empty asks for one approval from anyone. |
| `refreshSeconds` | `120` | How often to read again, 15 at least. `0` turns the timer off. |

The pull request is also read when the session starts, after a turn ends, on `/gate` and on Refresh. A reading older than three refreshes (ten minutes at least) is no longer drawn as current.

One reading takes about four requests to GitHub, so at the default interval a session makes about 120 an hour, plus those after its turns. GitHub allows 5,000 an hour for most accounts. With many sessions open at once, raise the interval.

## What it runs

The commands are a list in `hooks/commands.ts`, each written out in full:

- `git rev-parse`, `git branch --show-current` and `git rev-list --count`, on your folder;
- `gh pr view --json`, for the pull request and its reviews;
- `gh api --method GET`, for the check runs, commit statuses and workflow runs of the head.

Only a branch, a number, a commit, a repository, a host or a page number varies, and each is checked before it is used. A test compares the whole list with a second copy and tries to build something else.

A session with nobody at the prompt (`claude -p`) reads nothing.
