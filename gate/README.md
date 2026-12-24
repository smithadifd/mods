# gate

A Claude Code mod that shows whether the current branch's pull request can be merged, and what that rests on. A green tick on a pull request page can belong to an earlier commit, or cover a job that was skipped. This mod reads every job, review and run for the one commit that would be merged, and says so when it cannot tell.

It reads through `git` and `gh`, and never merges, comments, fetches or changes anything.

## Install

From a clone of this repository, start a session with the mod:

```
git clone https://github.com/smithadifd/mods
claude --plugin-dir ./mods/gate
```

Once this repository's marketplace file lists the mod, `/plugin install gate --marketplace smithadifd/mods` at the prompt of a terminal session installs it. It needs `git` 2.22 or newer and [`gh`](https://cli.github.com), signed in with `gh auth login`.

## What it draws

**A status segment**, in the row under the prompt, while the branch has an open pull request:

```
gate ✓ 6/6 green, 2 reviews
gate ○ 4/6 green, 2 skipped, review outdated
gate ✓ 6/6 green, 2 reviews, read 14m ago
gate ? jobs not known
```

The mark is the worst of the jobs: `✗` one failed, `?` one is not known, `…` one is still going, `○` one ended without passing (skipped, cancelled, neutral or stale), `✓` every one passed. With `jobs` set it is also `?` while a workflow leaves open whether one of them is still to come. The segment adds `draft`, `2 unpushed` when your folder has commits the pull request lacks, and the age of the reading once it is older than two minutes (`runningSeconds`). With no repository, branch, remote or pull request it draws nothing.

**A band above the prompt**, with a Hide button, only when the head has moved since the last review, or when GitHub's request limit hides a gate that was shown before. It goes away when the new head is reviewed or GitHub answers again, and comes back if the head moves again. The author's own replies do not count as a review, unless the author is the only reviewer.

**A pane**, on `/gate`:

- the verdict: `Ready to merge`, `Not ready` or `Not known`, with every reason under it;
- each job's conclusion on the exact head, with its workflow and how long it took;
- each reviewer, what they said, and on which commit;
- your folder's commit against the pull request's, with the commits that are not on it yet;
- the merge line, pinned to the head that was read: `gh pr merge 7 --repo octo/demo --match-head-commit <commit>`. Copy it with `c`. The mod never runs it, and it names no merge method, so `gh` asks you for one.

**Two lines under a `gh pr merge` command** in the transcript: the gate as it stood when the command was sent. They stay as they were, whatever happens to the pull request later. The mod reads the pull request the command names. When it cannot tell which one that is (a shell variable, a `cd` first, two merges in one command), it says the gate is not known. It says so too when the pull request was already merged: the reading runs beside the command, so that can be the very merge you sent.

A merge command that names your folder's own pull request, by number, branch or address, has your folder's commits compared as a bare `gh pr merge` does. They are not compared, and the lines say nothing about them, when it names another pull request or one whose branch is in a fork, or when the mod cannot tell your folder's repository from its remotes.

## When it says ready

Every one of these has to be known and good:

- the pull request is open and not a draft;
- every job that gates has concluded `success` on the head, and every workflow run on that head has finished. Skipped, cancelled and neutral are not green;
- someone has approved that head. With review families set, someone from each family has;
- nobody's request for changes still stands, and the head has not moved since the last review;
- your folder has no commits that the pull request lacks (under a merge command, where the two are compared);
- GitHub itself reports no conflict and no unmet branch rule.

Anything that could not be read makes it `Not known`, or `Not ready` where something else is wrong as well, and never ready: no run on the head, a refused read, an answer that is cut short or is for another commit. A job with a conclusion the mod has not heard of is not green.

When a workflow ran more than once on the same head for the same event, the newest run counts and the pane says how many were left out.

## Options

| Option | Default | What it is |
| --- | --- | --- |
| `jobs` | empty | The names of the jobs that must be green, separated by semicolons: `build; test (22)`. The names are the ones the pane shows. Empty counts every job on the head. A named job that has not run is not green; the others are still listed. The gate is then not known while any workflow on the head has not finished, since it may still start a job of a named name, and when one ended without passing and lists no job at all. So a workflow that waits for an approval keeps the gate at not known until it is approved and has finished. |
| `reviewFamilies` | empty | Labels for groups of reviewers by login: `people=alice+bob; bots=review-bot`. Each group must approve the head. Empty asks for one approval from anyone. |
| `refreshSeconds` | `900` | While nothing runs: how often to ask GitHub one question, 300 at least. `0` turns the timer off; what you do and what is sent is then still followed. |
| `runningSeconds` | `120` | While checks run: how often to ask GitHub one question, 60 at least. `0` asks no more often than at other times. |

## When it asks GitHub

A **question** is one `gh` command. A **full reading** is four: the pull request, its check runs, its commit statuses and its workflow runs. When nothing has run yet there is a fifth, for the branch's last run.

| When | What it asks |
| --- | --- |
| The session starts | a full reading, unless another session has one to share |
| The branch was sent or fetched, from this session or any other | one question within half a minute, and a full reading once GitHub shows the new commit |
| A `gh` command ran in the session | one question at the end of the turn, or half a minute later; one every two minutes at most |
| `/gate` and Refresh | a full reading; a second press within ten seconds asks nothing |
| Checks are running | one question every two minutes, and a full reading once they have ended. A check that hangs is asked about less and less, down to once in 15 minutes |
| Nothing is going on | one question every 15 minutes, and a full reading only if the answer has changed. Every fourth question is about the workflow runs, since one that waits for approval is not in the other answer |
| `gh pr merge` is sent | a full reading at that moment, whatever is on screen |

The end of a turn is no reason to ask by itself. That the branch was sent is seen with `git` on your folder, every half a minute and at the end of a turn, which asks GitHub nothing. From that moment the older reading is drawn as not known. GitHub can name the old commit for a moment after that, so its answer is believed only once it names the new one, or after ten minutes.

A pull request opened on the web is found by the next question, so within 15 minutes. A review or another change on the web is found within 15 minutes too, or 30 when the next question is the one about the workflow runs. Refresh finds either at once.

With the default options, in the first hour of a session:

| | Questions to GitHub |
| --- | --- |
| nothing going on | 8, and 4 in each hour after it |
| a turn every minute, and nothing changed | 8 |
| checks that run for ten minutes | 15 |
| three sessions on one repository and branch | 8 for the three together |

GitHub allows most accounts 5,000 requests an hour, shared by everything that uses the account.

**An old reading is not drawn as current**: after three slow intervals, 45 minutes by default and also with the timer off, the segment and the pane say so instead.

**Sessions on this machine share a reading.** The one that reads puts the result in the mod's own store, under the repository and the branch, with the head and the time; the others draw it with its age and ask nothing. Two that want to read at once make one reading. One that is killed while it reads holds the others up for two minutes at most. A stored reading that does not parse, is for another repository, branch or head, or is too old is dropped, and a session that cannot use the store reads alone. What is stored holds the pull request's title, jobs and reviews, and nothing of your folder or options. A session that reads removes what is more than a day old.

**When GitHub's request limit is used up**, the gate is not known, in every place it is drawn, and nothing older is shown in its place; the other sessions follow within half a minute. A merge command that this session was reading at that moment is not known either. The mod then asks nothing, not for Refresh or a merge command either, until the time GitHub names. Without such a time it waits 2 minutes, then 4, then 8, up to an hour. After that it makes a full reading.

## What it runs

The commands are a list in `hooks/commands.ts`, each written out in full:

- `git rev-parse`, `git branch --show-current`, `git rev-list --count`, `git for-each-ref` and `git config --get-regexp`, on your folder;
- `gh pr view --json`, for the pull request, its reviews and the short list of its checks;
- `gh api --method GET`, for the check runs, commit statuses and workflow runs of the head, and after a refusal for the time the request limit starts again.

Only a branch, a number, a commit, a repository, a host or a page number varies, and each is checked before it is used. A test compares the whole list with a second copy and tries to build something else.

The git configuration is read for the addresses of your remotes only. An address can hold a password, so it is never drawn or stored.

A session with nobody at the prompt (`claude -p`) reads nothing.
