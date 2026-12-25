# denials

A refusal is final, and counted. This mod watches the permission verdict on each tool call Claude makes, counts the ones that were denied or asked about, and lists them with their reasons.

It never changes a verdict. What Claude Code decided is what Claude Code gets back, for an allow, an ask and a deny, and also when the mod's own code fails. The tests in `tests/verdict.test.ts` hold it to that.

## What it draws

- **One label in the prompt footer**, beside Claude Code's own mode labels: `2 denied, 1 asked`. At zero nothing is drawn.
- **A pane, on `/denials`**: the counts, the counts by tool, then each call, newest first, with its time, the tool, the first line of what it asked for, the reason and who decided. The newest 150 calls are listed; older ones stay in the counts. **The first line is drawn as the call sent it**, less characters that show nothing or change the reading order, so a password or a token in it can be read in the pane. The pane has no button: it cannot retry a call or allow one.

There are no options, and the mod opens nothing unasked. Install it as the [root README](../README.md) describes, by the name `denials`.

## What is counted

- **Denied**: a rule, a hook, a mod or auto mode's classifier refused the call.
- **Asked**: the verdict was to ask. In auto mode most asks go to the classifier first. One it allows was put to nobody and is not counted; one it refuses is counted as denied; one it gives no verdict on stays an ask.
- One call is counted once, and nothing takes a refusal back out of the count.
- A tool whose own purpose is to ask you something, such as a question or a plan to approve, can count as an ask.
- Calls made by subagents count, and are marked. Calls that other mods or settings hooks make on their own do not.

Who decided is shown where the verdict says so: a rule as you wrote it, a hook's event, another mod, an option, or the classifier. A verdict from the permission mode or from a tool's own check names nobody, and the pane says `not reported`.

## What it cannot tell you

- **What you answered.** Nothing tells a mod whether a person said yes or no to an ask. The pane says so, and the mod does not guess it from a call that failed.
- **Whether a refusal by a `PreToolUse` hook in your settings is counted.** The interface does not say plainly that such a refusal still raises the event this mod listens to. This is not verified either way.
- **A call another mod refuses before the permission check.** It never reaches the check, so it is not counted.
- **A verdict changed after this mod saw it.** A mod loaded above this one can still turn an ask into an allow or a deny. This mod shows the verdict that passed through it.

## What it keeps

The list of calls is held by the running session and is never stored, because the first line of a call can hold anything you or Claude typed. After a restart the counts come back and the list does not: the pane then gives the number of earlier calls and lists the new ones.

The mod's own store, one file that your sessions share, gets counts only, under the session's id: denied, asked, asks with nobody named to answer them, counts by tool name, denials by kind of decider, and the time they were written. No command, path, rule or reason is stored. A session that restarts under the same id carries on from its counts.

The store is cleaned up when a session adds its first counts and more than 500 sessions are held. Then only counts last written more than 30 days ago go, the oldest first, down to 500; the rest stay, even past 500. Cleanups that overlap keep to the same 500, unless the computer's clock is set back by more than 30 days while they run.

A session writes its counts at the end of a turn when they have changed, are gone from the store, or were last written more than a day ago, and once more when it ends, changed or not. If they are the counts it wrote last, or took over from the store when it started, it keeps the ones the store holds by then and renews only their time, so it does not lower what another process running the same session has stored; an entry this version cannot read is then left alone. If they have changed, they replace what is stored. After the mod is loaded again within a running session it no longer knows what it wrote last, so its next save replaces what is stored, even higher counts from another process. A session that never counted anything writes nothing. So while the store takes its writes, a session that had a turn in the last 29 days keeps its counts. One that had no turn for 30 days can lose them once more than 500 sessions are held; the end of its next turn, or its own end, writes them again. If it is killed without an end instead, its old count is lost, and a restart under the same id counts from zero.

Nothing waits long for the store. If it does not answer when a session starts, the session counts from zero and its counts are not stored, so a smaller number never replaces the one held. If it does not answer when a session ends, the session ends after a second and the last counts may be missing.

A write lands only if the session's entry has not changed since it was read. If it has, or if the store refuses the read or the write with an error, the session reads the entry again and tries again, five times in all. If every try fails, one dim line in the transcript says that the tally was not stored: once for all the turns of a session, and once more if its last save fails too. After a turn, the end of the next one checks again. At a session's end there is no next one, the last counts may be missing, and Claude Code may close before it draws the line; it is then only in the debug log, if you run with `--debug`. A save that takes longer than five seconds, or than the second a session's end waits, can be given up with no line.

## Checks

```sh
claude plugin validate --strict denials
tsc -p denials
claude plugin test denials
```

`validate` lists two `gating hook without .catch` lines, for `tool.check` and `tool.judge`. That is meant: a hook with no `.catch` that fails is skipped and Claude Code's own verdict stands, where a `.catch` that answers `deny` would turn a bug in a counter into a refusal.

Built and tested on Claude Code 2.1.357.
