# seats

Who is working on what, across the Claude Code sessions on one machine. This is the first part, and it draws nothing yet: each session that loads the mod keeps a small reading of itself in the mod's store. A pane that lists the sessions comes in a later change and reads these readings.

It runs no program, opens no file of yours and sends no request.

## What is written, and where

One entry per session in the store Claude Code keeps for this mod: a JSON file under your Claude Code configuration folder, on this machine, which all your sessions share. The key is `reading:` and the session's id. The value looks like this:

```json
{
  "version": 1,
  "folder": "/work/garden",
  "model": "model-a",
  "effort": "high",
  "tokens": 42000,
  "window": 200000,
  "state": "busy",
  "costEstimateUsd": 0.75,
  "lastActivityAt": 1894708800000,
  "writtenAt": 1894708800000
}
```

| Field | What it is |
| --- | --- |
| `version` | The version of this format, `1`. |
| `folder` | The session's project folder, **as a full path**. |
| `model` | The session's model. |
| `effort` | The effort level of the session's last request. Left out before the first one, on a model that takes none, and once the model has changed since. |
| `tokens` | The size of the context at the last response. |
| `window` | The model's context window, in tokens. |
| `state` | `busy`, `waiting` or `idle`; see below. |
| `costEstimateUsd` | What the session has cost so far, in US dollars. It is Claude Code's own **estimate** at list price; on a subscription it is not a charge. |
| `lastActivityAt` | When the session last did something, in milliseconds since 1970. |
| `writtenAt` | When this entry was written, in the same milliseconds. |

A figure that Claude Code does not report is left out. It is never written as zero and never guessed.

**Nothing from the conversation is written**: no prompt, no answer, no file name, no tool input. The project folder is the one path in a reading. The mod follows the model's requests to know that one went out, at which effort, and that its response is in; the response passes through unread.

To keep the folder path or any of the rest out of the store, turn [publishing off](#option).

## When it is written

- **On a change**, when Claude Code reports one: the state and the effort at once, the context, the cost and the model at the end of a turn. What moves in between, such as the context with every response, goes out with the minute's write, not one by one.
- **Every minute** in any case, so that an unchanged session can be told from a dead one.

`lastActivityAt` moves only with activity: a model request going out, its response coming in, a change of state. The minute's write does not move it, so a session that is stuck looks stuck.

No turn, prompt or session start waits for the store. A write that fails, or has no answer after five seconds, is given up, and the next minute's write takes its place. Every write names the version of the entry it read before, so one that comes through late cannot replace a newer one.

## States

All three come from Claude Code's `session.state` event, and at the start from the session's own answer to the same question.

| State | When |
| --- | --- |
| `busy` | A turn or a background agent is running. |
| `waiting` | The session needs you: a permission prompt, a question or another dialog is open. |
| `idle` | The turn is finished and no background agent is running. |

A sub-agent's requests count as activity of the session and never change its state or its effort.

What is not detected:

- a shell command left running in the background: the session reads `idle`
- why a session waits
- a long tool call: nothing is heard until it is done, so `lastActivityAt` stands still while the state is `busy`
- a new effort level before the first request that uses it

## When it is removed

- **When the session ends**, its reading goes. The end waits for this for half a second at most. After `/clear`, or a resume in the same window, the old reading goes and the session that follows writes its own, with its first change or within a minute; where the same session comes back, with its first request or within two minutes.
- **A session that dies** cannot remove its reading. A reader tells it by `writtenAt`: more than three minutes old means that at least three writes are missing. The session has died, or its machine was asleep. A removal that fails at a session's end leaves the same kind of entry.
- **After a day** without a write, a reading is removed by the next session that starts with the mod loaded. It is removed only while it is still the entry whose age was read, so a session that comes back at that moment keeps its fresh one. An entry without a readable time of writing has no known age and is left alone.

A session removes its own reading or one older than a day, and nothing else. If its own is removed while it still runs, as after a night asleep, it is back within a minute.

## Reading the readings

`hooks/reading.ts` holds the type, the one writer and the one parser. The parser takes the format above and nothing else: a reading of another version, with a field missing, unknown or of the wrong kind, is dropped whole. The reading of a newer version of the mod is dropped the same way and keeps its full day in the store.

Only sessions with this mod loaded appear. A session that runs without it, on another machine or with another configuration folder is not there, and its absence says nothing about it. One session open in two windows has one reading, that of whichever wrote last.

## Option

| Option | Default | What it is |
| --- | --- | --- |
| `publish` | `true` | Keep this session's reading in the store, its full folder path included. |

Turned off, nothing is written, and the session's own reading is removed at once. Readings of other sessions are left as they are.

Set it in `/config`, or for a `--plugin-dir` load under `pluginConfigs.seats.options` in `~/.claude/settings.json`:

```json
{ "pluginConfigs": { "seats": { "options": { "publish": false } } } }
```
