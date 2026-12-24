# denials

A refusal is final, and counted. This mod watches the permission verdict on each tool call Claude makes, counts the ones that were denied or asked about, and lists them with their reasons.

It never changes a verdict. What Claude Code decided is what Claude Code gets back, for an allow, an ask and a deny, and also when the mod's own code fails. The tests in `tests/verdict.test.ts` hold it to that.

## What it draws

- **One label in the prompt footer**, beside Claude Code's own mode labels: `2 denied, 1 asked`. At zero nothing is drawn.
- **A pane, on `/denials`**: the counts, the counts by tool, then each call, newest first, with its time, the tool, the first line of what it asked for, the reason and who decided. The newest 150 calls are listed; older ones stay in the counts. The pane has no button: it cannot retry a call or allow one.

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

The list lives with the session and goes with it. The first line of a call can hold anything you or Claude typed, so it stays there.

The mod's own store, one file that your sessions share, gets counts only, under the session's id: denied, asked, asks with nobody named to answer them, counts by tool name, and denials by kind of decider. No command, path, rule or reason is stored. The newest 500 sessions are kept. A session that restarts under the same id carries on from its counts.

## Checks

```sh
claude plugin validate --strict denials
tsc -p denials
claude plugin test denials
```

`validate` lists two `gating hook without .catch` lines, for `tool.check` and `tool.judge`. That is meant: a hook with no `.catch` that fails is skipped and Claude Code's own verdict stands, where a `.catch` that answers `deny` would turn a bug in a counter into a refusal.

Built and tested on Claude Code 2.1.357.
