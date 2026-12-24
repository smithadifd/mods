# trail

What a Claude Code session has loaded, and where it has been.

A session fills its context from many places: instruction files, skills, tool schemas, and every file it opens. `trail` shows both halves: what is in the context now and from where, and which areas of the workspace the session's files are in.

## What it draws

**One segment in the status row**, beside whatever is already there: the two areas with the most files, counted in files, and how many more there are.

```
trail app 8 files, docs 3, +2 areas
```

Nothing is drawn while no file has been touched. `(partial)` follows when the mod knows that its list is not whole.

**A pane, on `/trail`:**

- **Where this session has been.** The areas with their files, the most files first. Areas are ranked by files touched, not by tokens: the engine counts message tokens by tool, never by file.
- **Before the last compaction.** The same, dimmed, for what was touched only before it.
- **What a compaction would drop.** The size of the messages, and how many files' and commands' worth of content is in them.
- **What is loaded.** The engine's own context breakdown: each part of the window with its tokens, then the instruction and memory files, skills, MCP tool schemas and agents with where each came from, and the messages by tool. Every figure is the engine's estimate.

Long lists fold, with a button to show the rest. `r` reads again.

An **area** is the repository a file sits in, and every working copy of one repository is one area. A file in no repository belongs to its top folder under the session's folder; a file outside that folder too belongs to `outside the session folder`.

## What it reads

The mod reads four things from the engine, when a turn ends and when you open the pane:

1. **The session's own list of tool calls since the last compaction**, and that of each sub-agent, by its id. From a call it takes the **tool's name** and, for `Read`, `Edit`, `Write`, `NotebookEdit`, `Grep` and `Glob`, the **path**. Beside those it looks at two marks the engine puts on a call: whether it failed (then it is left out) and the id of the sub-agent it started. It does not read message text, tool results, shell commands or any other argument, and none of them is kept or drawn. When a compaction runs, it takes the same from the rows before and after it.
2. **The context breakdown**, only while the pane is open, in the form that is estimated on your machine and sends no request.
3. **The repository a folder is in**, by asking the engine about each folder once.
4. **The session's id and folder**, and the ids of the sub-agents running now.

It opens no file, runs no command, sends nothing, and reads no other session. It hooks no tool event, so a call's input and result pass as they are. The trail is kept in the session's own state and ends with it.

## What it cannot show

- **Files touched by shell commands are not listed.** A command that reads, writes or searches files names them only in its text, which the mod does not read. The pane counts the commands and says so. Where searches run as shell commands, no search is listed.
- Files the engine attaches by itself are not tool calls, so they are not in the trail.
- A file call that names no full path is counted, not listed.

## Names and paths

A pane's drawing can be stored off your machine, for example while a session is controlled from another device. Files are drawn by name alone unless the engine says plainly that this is not so; then the pane shows the path under each area, and the instruction files' full paths.

## Install

```sh
claude plugin install trail@mods
```

Add the marketplace first, as the [repository's README](../README.md#install) shows. The mod has no options. To run it from a clone, start a session with `claude --plugin-dir ./trail`.

Built and tested on Claude Code 2.1.357. The interface mods use is in early access and may change between releases.
