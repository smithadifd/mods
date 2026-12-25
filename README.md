# mods

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Claude Code mods: panes that sit beside the chat in a Claude Code session and draw what a person needs to see while an agent works. Each mod is its own plugin and installs on its own. There are two: `ledger`, a read-only pane over an append-only item ledger, and `meter`, a footer meter for the context and the plan windows.

## Why

A Claude Code session is a conversation, and a conversation is a poor place to keep state. The things a person wants to glance at while an agent works, such as what is waiting on them, what moved since they last looked, and what was decided and on which words, are either asked for again and again, which costs a turn and some of the context window each time, or scrolled past and forgotten. A pane that stays open beside the chat and re-reads its source on a timer answers those questions without a prompt.

Claude Code's plugin system lets a plugin ship a hooks module: code the engine loads into every session, which can open a pane, draw it from the engine's own elements, register a slash command and run a process. That is what a mod here is. It runs in the engine, not in the model's context, so an open pane costs the conversation nothing.

The mods here support one way of working: a person and several agents sharing a body of work whose record is kept as events in a ledger. What the pane shows is derived from the same log the agents write to, never from a copy of it.

## What this is

One marketplace file at the root and one plugin folder per mod. A mod runs hooks in every session it is installed in and carries its own options, so you install only the mods you want, each by name.

| Mod | What it draws | Reads |
| --- | --- | --- |
| `ledger` | A `/ledger` pane: what needs you, every item, one item's card and log, the decisions and the words they rest on, and a search. A band above the prompt while an ask waits for an answer. | The [ledger](https://github.com/smithadifd/ledger) CLI, read verbs only. |
| `meter` | A meter in the prompt footer: how full the context is and how each plan window is pacing. A band above the prompt once the context passes a line you set. | The session's own usage figures, from Claude Code. |

The difference is in how each mod is built. Every mod ships its tests, which `claude plugin test` runs against the engine itself; type-checks against the engine's own declarations; and passes `claude plugin validate --strict`. Every change is reviewed before merge by a reviewer with no context of the build, and code changes also by a second model family, with the guarded line reverted and the test shown failing. A mod that reads a person's data runs a fixed list of read commands and nothing else: for `ledger` the list is code, and a test proves that a write verb cannot be built.

## How it fits together

```mermaid
flowchart LR
    P["person"]
    subgraph session["one Claude Code session"]
        C["chat"]
        subgraph mod["ledger mod (hooks module)"]
            CMD["/ledger command"]
            V["view state<br>one value, kept across reloads"]
            UI["pane<br>Home · Needs you · Items · By seat · Decisions · Search"]
            B["band above the prompt<br>open asks, age of the oldest"]
        end
    end
    S["store all sessions share<br>ask ids and times"]
    CLI["ledger --json<br>doctor · query · ready · decisions · questions<br>card · export-item · events · search · verify"]
    DB["one SQLite file<br>events, append-only"]
    A["agents and scripts<br>write through the same CLI"]
    P --> C
    P --> CMD --> V --> UI
    V -- "read verbs: on open, on Refresh,<br>every refreshSeconds" --> CLI --> DB
    B <--> S
    B -- "questions: once a minute,<br>by one session for all" --> CLI
    A --> CLI
```

The pane never opens the database file. It runs the ledger CLI with `--json`, reads the envelope and draws. The ledger's own rule, that the CLI is the only door, holds for the viewer as it does for the writers. Whatever the pane shows is a projection of the events, re-read on a timer, and the item screen keeps the ledger's own footer saying so.

## Install

You need Claude Code 2.1.275 or later and `git`. Install a release by naming its tag, so what you get is the code that was tagged and not whatever `main` holds on the day. Each release of a mod is tagged `<mod>--v<version>` (the tags are listed in [CHANGELOG.md](CHANGELOG.md)); the current `ledger` release is `ledger--v0.3.0`. From a shell:

```sh
claude plugin marketplace add https://github.com/smithadifd/mods.git#ledger--v0.3.0
claude plugin install ledger@mods
```

After a later release, put its tag after the `#`. This command prints the newest `ledger` release tag (it needs `git` and the network):

```sh
git ls-remote --tags --refs --sort=-v:refname https://github.com/smithadifd/mods.git 'ledger--v*' | sed -n '1s|.*refs/tags/||p'
```

The install command may end by saying that 5 userConfig options are not yet set: they are the five options in the Options table below, and that is expected until you set them. Set the options when asked (pick the scope too: user, to have it in every session). A non-interactive install asks nothing, so set them afterwards by sending `claude plugin configure` a JSON object of single-line strings on stdin, with the option names from the Options table below:

```sh
echo '{"command": "ledger", "db": "/path/to/ledger.db"}' | claude plugin configure ledger@mods --values-stdin
```

Leave an option out of the object to leave it alone: `claude plugin configure --help` says options left out keep their values, so on a first install an option you omit stays unset. Run `claude plugin configure ledger@mods` with no flag to see the options and which are unset. At the prompt of a terminal session, the same two steps are `/plugin marketplace add https://github.com/smithadifd/mods.git#ledger--v0.3.0` then `/plugin install ledger@mods`. In the desktop app, where `/plugin` does not run, click + next to the prompt box, then Plugins, Add marketplace with `https://github.com/smithadifd/mods.git#ledger--v0.3.0`, then Add plugin.

Without the `#ledger--v0.3.0` the marketplace follows `main`, which can be ahead of the last tag and then installs code no release has carried. A marketplace added at a tag stays on that tag. To move to another release, newer or older, remove the marketplace (see Uninstall), add it again at that release's tag and install the plugin again. Removing the marketplace uninstalls the plugin, and Claude Code says it deletes the plugin's saved options too, so set the options again afterwards, as above.

To run a mod from a clone instead, with a reload on every save, start a session with `claude --plugin-dir` pointed at the ledger folder of your clone, or name that folder in `CLAUDE_CODE_PLUGIN_DIRS` in the `env` block of the settings file under your install root; the mod's options then live under `pluginConfigs.ledger.options` in the same file. Use one route, not both: a session that loads the same mod twice refuses the second `/ledger`.

`meter` is in no tagged release yet, so the marketplace added above, at `ledger--v0.3.0`, does not hold it and `claude plugin install meter@mods` finds nothing there. Until a release carries it, run it from a clone in the same way, with `--plugin-dir` pointed at the meter folder. Once one does, add the marketplace at that release's tag, `meter--v<version>`, and install `meter@mods` from it; a marketplace already added at an older tag has to be moved to that one first, as above.

## Uninstall

Remove the plugin, then the marketplace that offered it:

```sh
claude plugin uninstall ledger@mods
claude plugin marketplace remove mods
```

`plugin uninstall` also removes the plugin's data directory; add `--keep-data` to keep it. Neither command touches the ledger CLI or your ledger database: the mod only ever read them.

If you ran the mod from a clone instead, stop passing `--plugin-dir`, or take the folder out of `CLAUDE_CODE_PLUGIN_DIRS` in the `env` block of `~/.claude/settings.json`, and delete the `pluginConfigs.ledger` block from the same file.

## The ledger mod

[The ledger](https://github.com/smithadifd/ledger) keeps the work items of one body of work, the questions asked about them and the decisions taken, as events in one SQLite file written through one CLI by people and agents alike. A person opening `/ledger` has three questions, and the pane answers them in that order: what needs me, what is moving, and what was decided, on which words.

### Screens

Six tabs, each with a hotkey, and `/ledger <word>` opens straight to one:

- **Home** (`h`). The database path and schema from `doctor`; the chain (`v` runs `verify`, and the result and when it ran stay on screen); the state of the search index, drawn dim as information (never in a warning colour) when it is `stale`, `behind` or `missing`, with one line under it naming doctor's reasons (sources added or changed), and in the warning colour only when the ledger says the index cannot be built where it is; one stacked bar per item type, split by status and scaled to the largest type, with a legend in words; four tiles (ready, blocked, open decisions, claimed) that open the list under that filter; a sparkline of items touched per day over the last 30 days; the claims that need letting go, as plain text (the expired claims `doctor` lists and, when `doctor` carries a `stale_claims` list, the lease-less claims older than 7 days), each row the item id, how long ago the lease ended or the claim was taken, and the ledger's own release command for a person to run in a shell, written the way the pane runs the ledger (its command words, `--db` naming the database it read, a `cd` into its folder when one is set, then `state ITEM --status open`, every word quoted for the shell; a pane that knows no database path prints none), ten rows at most per list; and the items claimed now. The pane runs none of it: the command is text, there is no button for it, and a ledger that sends no `stale_claims` draws no stale section.
- **Needs you** (`u`). Every open ask across items, oldest first, then blocked items, then claims held, then claims that have outlived their lease. Each row opens the item. An ask's row has how long it has waited, its item, who asked and the item's title, with the question under it; an item with two open asks has two rows, and `j` and `k` turn the pages when there are more than fit. Who asked comes from the event that asked, read by its id once per ask; when it cannot be read, or names nobody, the row reads `not reported`. The ledger lists 1,000 asks at most and leaves out the newest: then the count reads `at least 1,000` and a line says the newest are missing. A ledger too old to list its asks gets a line that says so, and open decision items, oldest first, in their place. Any other block longer than its room ends in `and N more in Items`, which opens the list under the same filter with the same count.
- **Items** (`i`). Every item, claimed first, then open, blocked and closed, newest first within a status, each with its age, id, claim (its type when unclaimed) and title. Filters by type and by status, where `ready` is the ledger's own unblocked set and `claimed` is the claims still held: a claim whose lease has ended reads as open, which is how ledger 0.7.0 itself reports one. A ledger that still calls it claimed is drawn the same way: the lists from `doctor`'s expired claims, when `doctor` and `query` answered in the same refresh (otherwise an item keeps the status `query` gave it, since `doctor`'s older word may be about a claim that has been taken again), and the Item screen's header from the lease in the item's own events, when it is the lease of the claim the item's card names. Paged to the pane's height; `j` and `k` turn the pages. A child (an item linked `child-of` an anchor) is listed indented under its anchor when the anchor is in the list too, and the anchor's row carries the closed-of-total count (`2 of 3`); the children keep the list's order, since a `query` row names no `blocks` link. An anchor's closed children fold behind one `and N closed` line, except when the list is filtered to closed items. A child whose anchor is not in the list, and a row that names no anchor, is listed flat.
- **By seat** (`w`). The claimed items under one heading per seat, the seat being the claim label exactly as the ledger reports it (no trimming or case folding), seats in label order and each seat's items newest first, every row opening its item, whose Now and Links sections copy a resume line for each session it names. An item that is not claimed never appears here, even when its row still names a claim; it stays in Items, which the `Unclaimed items are in Items` button opens. A claimed item whose claim label is missing, blank or not a string sits under its own `Claimed, no seat label` heading, never dropped and never guessed into a seat.
- **Item** (from any row). Under the tab row, a strip of the item's sections, each with a hotkey and a count (`–` when empty): Now (`n`), Decisions (`e`), Links (`l`), Timeline (`t`), Spec (`p`), Documents (`m`) and, only when the item carries /ticket records, Ticket (`g`). A section's button scrolls the pane to it. A header line says where the item was minted from, the day, and when a claim's lease ends. **Now** answers where the item is and what it waits on: the next step, the latest stop stamp (phase, point, skills, refs), open questions with every option and the recommended one marked, blockers as rows that open the item, and the claim with its lease in words, in the error colour once it ended, then the item's sessions: each distinct session its events and `session` links name, once, the one named by the latest event first, with a **Copy resume line** button that copies `claude --resume <session>` (`no sessions recorded` when there is none). A session id is usable only when it is a string of at most 128 characters that starts with a letter or digit and holds only letters, digits and `. _ : -`; anything else (empty, not a string, a space, shell syntax such as `$(...)`, `;`, `|`, `&`, `<`, `>`, quotes or a backslash, a leading `-`, too long, non-ASCII) shows `session id unusable` and offers no copy. An expanded timeline row and a `session` link offer the same copy. The pane only copies the text; it starts no program and writes nothing. **Children**, between Now and Decisions and only for an anchor, lists each child with its status glyph, id, claim holder and title, under a header with the same closed-of-total count; a child opens its own item. **Decisions** has every election (the chosen option, the rejected ones, scope, the quote it rests on and a grant's id), the asks they answered, and decision records with their latest standing and result. **Links** groups every link by relation, a pull request as `repo#number`, an item link with its status glyph and title, a `url` target with a copy button; related items print one line saying what they wait on, and documents one line pointing to the Documents section. **Timeline** is every event, newest first under day lines, with a loop step and its completion folded into one row carrying its round and how long it ran; Enter or a click expands a row to its payload and its provenance (actor, harness, model, session, time to the second, idempotency key, hash), and the expansion survives a re-read; a kind filter and an oldest-first toggle narrow and turn it, and past 40 rows only the rows near the window are drawn in full, so no row is dropped. **Spec** shows the current spec version (its size, merge class, source and rev, and `spec moved` when the item's claim was taken against an older version) with its body and acceptance criteria drawn as Markdown wrapped to the pane, then every earlier version newest first, one line each (version, day, size, event id); Enter or a click on an earlier version expands it to its own body, from the events the pane already holds, and an event with no string body says `body not recorded`. The strip's Spec count is the number of versions. **Documents** lists every document attached to the item with `ledger doc add` (a `doc.attached` event, ledger 0.1.20 or newer), newest first, one row each: its title (its role when it has none), the role, the media type, the size in bytes, the first twelve characters of its sha256, when it was attached and by whom, and `credential override`, in the warning colour, when the ledger attached it over a credential-shape hit. The pane reads only those fields: it never decodes or draws a document's bytes, a document's timeline row is drawn from the same fields, and its expanded payload shows `(not shown: N bytes)` in place of `content_b64`. A field the event lacks reads `–`; an event whose payload is not an object, or whose sha256 is not 64 lowercase hex characters, is one row reading `unreadable document event N` with the reason. The strip's Documents count is the number of rows, `–` when there are none. **Ticket** is the /ticket skill's pass record, drawn from what the skill writes into the ledger: its plan, decision and review records (item notes framed `ticket-plan:v2`, `ticket-decision:v2` and `ticket-review:v2`, each followed by the record's JSON) and its tried records and stop stamps (`item.tried` and `item.stopped` events whose `source` is `ticket`). It lists the plan revisions newest first, each criterion marked passed (✓) or not passed (✗) by the latest review round on that revision, or unchecked (·) when no round on that revision checked it under the same wording; the plan's steps, a skipped step's reason, the diff statement and the open questions; then the goes (gate, plan revision, who and the words), the review rounds (verdict, plan revision, criteria passed, reviewer, evidence, findings), the tried records and the stop stamps, the skill's own close stamp marked `close`. An item with no ticket frame has no Ticket section and no Ticket in the strip, even when it has tried records or stop stamps. A frame of another kind or version, a body that is not a JSON object, or a record missing a field the section draws is listed under Unreadable with the frame and the reason, and is never drawn as a guess; the rest of the screen stands. The strip's Ticket count is the number of rows the section lists. From the ledger's resume card come only what the ledger alone derives: next step, open questions, blockers, progress and duplicated-by. Everything else is drawn from the item's own events (`export-item`), so the card's word bound cannot hide it. If the events cannot be read, each section they feed says so and the card's sections stand; if a re-read is refused, the last good detail stays on screen, dimmed, with the age of the read it shows. The pane reads its width on every draw: under 70 columns the header stacks and timeline rows put their summary on a second line, from 120 the timeline adds the model and the time to the second. Keys: `x` back to the list, `c` copies the id, `a` and `f` step to the previous and next item in the list the item was opened from, `b` goes back through items opened from one another, `o` copies the first PR link (or, with none, the first url), and `n e l t p m g` jump to a section. (The engine takes only a digit or a lowercase letter as a hotkey, so the step keys are letters.)
- **Decisions** (`d`). Every decision record, newest first: standing, day, who, item and effect. A row expands to the verbatim words the decision rests on, who recorded it and as what, the tags, and what superseded it. Filter by standing.
- **Search** (`s`). A field over the ledger's own index; a hit on an item opens it.

`/ledger ITEM-1` opens an item, and a word that names no item is searched for; `/ledger phase close` searches; `/ledger blocked` (or `ready`, `open`, `claimed`, `closed`) lists under that status; `/ledger needs` opens Needs you; naming seats opens By seat. `r` re-reads at any time. A pane opened on a path with no database yet draws the ledger's quick start instead of an error, and reads again when you press Refresh.

The lists come from five reads (`doctor`, `query`, `ready`, `decisions` and `questions`), and each stands alone. When the ledger refuses one, or answers it in a shape the pane does not read, a notice above the screen names the read and the reason, and says what is not shown or how old what is shown is; the other lists are drawn as they were answered. A list that was never read says its rows are not known, not that there are none. What an earlier read left goes when the `command`, `folder` or `db` option changes, or the database is no longer there: the rows, the open item and the search results are dropped, and an open pane reads the ledger the options now name. With `folder` or `db` empty, the session's own folder or `LEDGER_DB` decides which ledger is read, and the pane does not notice a change there.

### The band

While at least one ask is open, a band above the prompt says how many are and how long the oldest has waited (`? 3 open asks, the oldest waiting 2d`), whether or not the pane is open. **Needs you** opens the pane on that screen; **Hide** puts the band away in this session until a new ask arrives. With no ask open nothing is drawn, and the band gives way while Claude Code shows a survey there. A new ask also gives one toast, once per ask and session; several found in one reading give one toast with their number. Asks that were open when the session started give none.

The asks are read once a minute, whatever `refreshSeconds` says and with the pane closed too, and by one session for all of them: the session that reads takes a claim in the store Claude Code keeps for the mod, shares what it found there, and the others draw from that. So more open sessions do not mean more reads; each session only runs `doctor` once by itself, and again when its folder or `LEDGER_DB` changes, to learn which ledger it is on. When the session that reads ends or stalls, another takes over within two minutes. A read that fails leaves the last result standing, with its age once that is more than two minutes; it is never taken for none open, and before a first good read nothing is drawn.

What is shared is the ids of the open asks, when each was asked, when they were read, and the claim: a random id and an end time. No question, title, item, name or path is written there. Each ledger has its own entry, under a digest of the database path `doctor` reports, so sessions on two ledgers never see each other's count. A session that cannot learn that path, or whose store does not answer, reads for itself. When `LEDGER_DB` or the session's folder comes to mean another ledger, the first one's count is not drawn again, and the band waits for a reading of the new one.

### Options

Set when the mod is installed, and afterwards in `/config` (or, for a `--plugin-dir` load, under `pluginConfigs.ledger.options` in `~/.claude/settings.json`):

| Option | Default | What it is |
| --- | --- | --- |
| `command` | `ledger` | How to run the ledger CLI: `ledger` when it is on `PATH`, or `python3 -m ledger` with `folder` set. |
| `folder` | empty | The working directory for the command, for `python3 -m ledger` from a clone or a vendored copy. Empty runs it from the session's own directory, and the pane does not notice when that one changes. |
| `db` | empty | The database path. Empty leaves it to `LEDGER_DB` in the session's environment, as the CLI reads it, and the pane does not notice when that one changes. |
| `refreshSeconds` | `60` | How often the open pane re-reads. `0` reads only on open and on Refresh. The timer skips the Search screen, so a re-read never clears what you are typing. The band does not follow it. |
| `band` | `true` | The band for open asks, its toast and their reads. Off, nothing is read, drawn or said for them outside the pane, and the session writes nothing to the shared store and gives up a claim it held. |

The mod supports ledger 0.1.19 and newer: that is the oldest ledger whose item list (`query`) the tests read from a real answer. They read eight of its verbs from ledger 0.7.0, and an item's events (`export-item`) from 0.1.18, 0.1.19 and 0.1.20 as well. An older ledger may work, but nothing here checks it. The list of open asks and the band need a ledger that has the `questions` verb; 0.7.0 has it. The tests read `questions` and `events` from answers written by hand in the shapes 0.7.0 prints. The mod runs the ledger in the session's own environment, so a `LEDGER_DB` set for the session is enough. It runs ten verbs, all reads: `doctor`, `query`, `ready`, `decisions`, `questions`, `card`, `export-item`, `events`, `search` and `verify`. Nothing in the mod appends an event; the ledger's own `doctor` and `search` may bring its search index, a derived file beside the database, up to date. The verbs it can build are the list `READ_VERBS` in `ledger/hooks/cli.ts`, and a test proves that a write verb throws.

### Colors and glyphs

Status and standing are drawn with the engine's theme keys, so the pane follows the person's own theme in light and dark. Each is also told by a glyph, so color is never the only carrier of meaning: `●` open, `◆` claimed, `✖` blocked and `○` closed for items; `●` settled, `◐` lean and `○` superseded for decisions. The bars on Home carry a legend in words.

## The meter mod

Two budgets run down while an agent works: the context window, and either a subscription's five-hour and seven-day windows or, on API billing, money. Both are easy to notice too late, and so is a session that answers from another model or at another effort than you thought. `meter` keeps all of it in sight without a turn or a command. It reads only what Claude Code itself reports about the session; it runs no program, opens no file and sends no request.

### What you see

- **A meter in the prompt footer**, after anything already shown there. On a subscription the plan windows lead: `5h 42% resets 3h00m · 7d 61% resets 2d4h · ctx 182k, handoff at 300k · opus 5.6 high · $2.50 list-price est.` On API billing, where there are none, the cost does: `$2.50 est. · ctx 182k, handoff at 300k · opus 5.6 high`.
  - `ctx` is the size of the context at the last response, then the next line it is heading for. Past the handoff line it reads `ctx 312k, past handoff line, limit 360k`, and past the limit `ctx 372k, PAST LIMIT 360k`. It turns yellow at nine tenths of the handoff line, bold yellow past it and bold red past the limit. In a model whose window is no larger than the handoff line it reads against the window instead, `ctx 150k/200k`, yellow from 80% full and red from 95%.
  - `5h` and `7d` are the plan windows, and `spend` a gateway's spend limit, each with the share used and the time to its reset. `fast` means use runs ten points or more ahead of an even pace to the reset. `spare` means the last fifth of the window has begun with at least 40% left, which the reset will discard. A window turns yellow when it is fast or 75% used, red from 90% used, and blue when it is spare. The share is rounded to a whole percentage, and the colors and pace words go by the rounded figure.
  - The model and the effort are those the main conversation's last request asked for; a subagent's are not shown. A model that takes no effort shows none. In a turn that changes either, the meter says so, `opus 5.6 high, was low`, and the next turn reads as normal again.
  - The cost is Claude Code's own estimate for the session, so it always carries `est.`; it is not a bill. Beside plan windows it reads `list-price est.`, since use inside a plan is not charged in dollars. `a price unknown` after it, or `$2.50?` where room is short, means the session used a model whose price Claude Code does not know and counted at another model's.
  - It takes at most three quarters of the row, less what is shown there before it, which is 60 columns at 80. As the room shrinks these go, in this order: the words `list-price` (it then reads `list est.`), the words around the context's line (`ctx 182k/300k`, or `ctx 312k past 300k`), the word `resets`, what the model was before (`new` stays), the time to each reset, the cost beside plan windows, the pace words, every plan window but the fullest, and the model. The context is the last to stay, or the fullest plan window while there is no context figure yet; in a very narrow row the terminal cuts it short. A cost is never cut: where it does not fit together with its `est.`, it is left out whole, also when it is the only figure there is.
- **A band above the prompt** once the context passes the handoff line, and again once it passes the limit, saying what to do about it. **Hide** puts it away until the next line is passed. It leaves by itself when the context is back under the handoff line, after `/compact` for example. Falling from past the limit to between the two lines passes nothing, so a hidden band stays hidden. Anything else drawn above the prompt stays, under the band.
- **One toast** each time a line is passed on the way up.

The *handoff line* is the context size at which you would rather have the agent write down where the work stands and carry on in a fresh session; the *limit* is the size you do not want to pass at all. Both are yours to set. A session with nothing to report yet, such as a new one on API billing before its first response, draws nothing.

### Options

Set when the mod is installed, and afterwards in `/config`, or with `claude plugin configure` as under Install. This sets a lower handoff line and limit:

```sh
echo '{"handoffTokens": "150000", "limitTokens": "180000"}' | claude plugin configure meter@mods --values-stdin
```

For a `--plugin-dir` load, set them under `pluginConfigs.meter.options` in `~/.claude/settings.json`.

| Option | Default | What it is |
| --- | --- | --- |
| `handoffTokens` | `300000` | The handoff line, in tokens. |
| `limitTokens` | `360000` | The limit, in tokens. One set below the handoff line counts as the handoff line. |
| `band` | `true` | The band above the prompt. The toast is not part of it and stays. |
| `footer` | `true` | The meter in the prompt footer. |
| `statusLine` | `false` | In the terminal, draw the meter in the status line under the prompt, after what a status line command of yours prints, and not in the footer. It is drawn in one of the two, never both. The desktop app has no such line: there the `footer` option alone decides. |

A token count that is not a positive number is read as the default.

## Writing a mod

A mod is a folder with three files: `.claude-plugin/plugin.json` (its name, version, description and `userConfig` options), `hooks/hooks.json` naming the module, and the module itself, `hooks/register.tsx`, which exports `register` and receives `on` for its hooks and `options` for the person's settings. A mod that keeps state adds `types/index.d.ts`. The `plugin-authoring` skill that ships with Claude Code documents the whole interface. The engine writes the API's TypeScript declarations beside a mod each time an interactive session loads it, into `.claude-plugin/types/`, which is why that folder is ignored here.

To add a mod to this repository:

1. Put it in its own folder at the root, named for the mod, with its tests in `tests/` as `*.test.ts` or `*.test.tsx`.
2. Add an entry to `.claude-plugin/marketplace.json` with `"source": "./<mod>"`.
3. Run the three checks from a machine where a session has loaded the mod (`claude --plugin-dir ./<mod>`), so the declarations are in place:

```sh
claude plugin validate --strict <mod>
tsc -p <mod>              # TypeScript 5.4 or newer
claude plugin test <mod>
```

No hard-coded paths: options and the environment carry what differs between machines, and a mod works against an empty source.

## How it is built

- **Tests beside the code.** Each mod's `tests/` run under `claude plugin test` against the engine itself, with the mod's hooks above the test's own `$`. The pane's tests mount it, press its buttons, type into its field and read the tree back, on the terminal and desktop surfaces alike, and seed a value an earlier version stored to show it is declined. The `ledger` mod has 461 tests across its CLI parsing, its model, its pane and its band, and its fixtures are answers real ledgers printed over made-up items, the newest from ledger 0.7.0, except those for `questions` and `events`, which are written by hand.
- **The engine's own declarations.** `tsc -p <mod>` type-checks against the API as the engine wrote it beside the mod, under `strict` and `noUncheckedIndexedAccess`.
- **CI runs what it can.** On every push to `main`, on every pull request, and again when a draft is marked ready: `claude plugin validate --strict` on the marketplace, then that check and `claude plugin test` on every folder at the root that holds `.claude-plugin/plugin.json`, listed in the marketplace or not, under the Claude Code version the mods were built against. The type-check runs on a developer's machine: the declarations it needs are written only by an interactive session, so a runner has none to check against.
- **Read-only by construction.** A mod that reads a person's data runs a fixed list of read commands and nothing else. The list is code, and a test tries a write.
- **Review before merge.** Every change is reviewed by a reviewer with no context of the build, and code changes also by a second model family. A fix lands with mutation evidence in its pull request: the guarded line reverted, the test shown failing, then passing again with the fix restored.

## Status and roadmap

`ledger` 0.3.0 (see [CHANGELOG.md](CHANGELOG.md)), with the unreleased changes on `main`, and `meter` 0.1.0, not yet released, are built and tested on Claude Code 2.1.357. The hooks-module interface is in early access on current builds and may change between releases; a mod here is checked against the build CI names.

In motion, in rough order:

- **Activity from events.** The Home sparkline counts items by the day of their newest event. The ledger's `events` verb lists events across items; the mod uses it only to learn who asked. With it the sparkline can count events per day, and a screen can list them as a feed.
- **Actions.** Answering an open question, adding a note, closing or reopening an item and linking a document, each through the CLI, each behind a visible confirm, each stamped so the ledger says a pane wrote it, and all opt-in. Never claiming an item: that is the work loop's.
- **More in the meter.** The model, its effort level and the cost in the footer, and a pane with the detail behind each figure.

## Built on

Little here is new. Each line names what this repository took from the source.

- [Claude Code plugins](https://code.claude.com/docs/en/plugins): the manifest, the marketplace file and the install road. The hooks module a mod is, with its `on(event, hook)` chain, `$.ui.open`, the `ui.render` tree and `$.process.run`, is Claude Code's own interface for code that runs in the engine, documented by the `plugin-authoring` skill that ships with it.
- [The ledger](https://github.com/smithadifd/ledger): the events, the `--json` envelope and the rule that the CLI is the only door, which the viewer keeps.
- [Edward Tufte, *Beautiful Evidence*](https://www.edwardtufte.com/tufte/books_be) (2006): sparklines, small word-sized graphics set in a line of text, which is what the activity line and the type bars are. The pane keeps the numbers beside them.
- [WCAG 2.2, Use of Color](https://www.w3.org/TR/WCAG22/#use-of-color): color is never the only way a status is told; each colored glyph has its own shape, and the legend has words.
- The engine's theme keys rather than a palette of the mod's own, so a pane reads as part of the session in light and dark.

## Contributing and support

To report a problem or ask a question, open an issue on the repository's GitHub issue tracker. Say which mod it concerns, the Claude Code version (`claude --version`), what you ran, what you expected and what happened; for the `ledger` mod, the output of `ledger --json doctor` helps. Report a security problem privately instead, as [SECURITY.md](SECURITY.md) describes.

To propose a change, open a pull request from a branch. Keep it to one change, and add or update a test that fails without it. Before you ask for review, `claude plugin validate --strict <mod>`, `tsc -p <mod>` and `claude plugin test <mod>` must pass.

## License

MIT. See [LICENSE](LICENSE).
