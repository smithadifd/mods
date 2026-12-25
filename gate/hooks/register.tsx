import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { MergeMark, Reading, View } from '../types'
import { READ_ENV } from './commands'
import { band, limitedWords, mergeRow, movedWords, pane } from './draw'
import { movedOf, segmentOf } from './judge'
import { parseMerge } from './merge'
import type { Merge } from './merge'
import { optionsFrom } from './options'
import { LOCAL_MS, watchOf } from './watch'
import type { Host, Watch, Why } from './watch'

const PANE = 'gate'
const TIMEOUT_MS = 30_000
const MARKS_KEPT = 50
const HIDDEN_KEPT = 20
const OTHER_FOLDER = 'a subagent sent it, and its folder may not be this one; name the pull request with --repo'
/** A `gh` where a command can start. One too many costs a question every two minutes at most. */
const GH = /(?:^|[\s;&|(/'"])gh['"]?\s/

const NOTHING: View = { read: null, hidden: [] }
// Change the tag when the fields change: it declines what an earlier version stored.
const view = atom({ plugin: 'gate', key: 'view' } as const, NOTHING, { shape: 'view-2' })
const isReading = atom({ plugin: 'gate', key: 'isReading' } as const, false)
const minute = atom({ plugin: 'gate', key: 'minute' } as const, 0)
const merges = atom({ plugin: 'gate', key: 'merges' } as const, [], { shape: 'merges-2' })

function hostOf($: EngineInterface): Host {
  return {
    now: () => $.clock.now(),
    after: (ms, fn) => void $.clock.after(ms, fn),
    run: argv => $.process.run(argv, { env: { ...READ_ENV }, timeoutMs: TIMEOUT_MS }),
    store: {
      peek: key => $.store.get(key),
      load: key => $.store.get(key, { isVersioned: true }),
      save: async (key, value, version) => {
        const { isSet, version: stands } = await $.store.set(key, value, { ifVersion: version })
        return isSet ? stands : null
      },
      drop: async (key, version) => void (await $.store.delete(key, { ifVersion: version })),
      keys: () => $.store.keys(),
    },
    show: async last => void (await update($, view, (current): View => ({ ...current, read: last }))),
    busy: async is => void (await update($, isReading, () => is)),
  }
}

/** The command of a Bash call, or null for any other call. */
function bashOf(tool: unknown, input: unknown): string | null {
  if (tool !== 'Bash' || typeof input !== 'object' || input === null) return null
  const { command } = input as { command?: unknown }
  return typeof command === 'string' ? command : null
}

async function look($: EngineInterface, watch: Watch, why: Why): Promise<void> {
  await watch.look(hostOf($), why)
  // Ages are drawn in minutes, and a drawing is made again only when something it read has changed.
  const now = Math.floor((await $.clock.now()) / 60_000)
  if ((await read($, minute)) !== now) await update($, minute, () => now)
}

/**
 * Reads the gate a merge names, live, at the moment the command is sent, and keeps it under the call's id. A
 * subagent may work in another folder, so its merge is read only when it names the repository itself.
 */
async function mark($: EngineInterface, watch: Watch, id: string, merge: Merge & { kind: 'target' }, isSubagent: boolean): Promise<void> {
  const askedAt = await $.clock.now()
  const asked: MergeMark = { id, askedAt, pin: merge.pin, read: null }
  await update($, merges, (list): MergeMark[] => [...list.filter(one => one.id !== id), asked].slice(-MARKS_KEPT))
  const readIt = async (): Promise<Reading> => {
    if (isSubagent && merge.target.repo === null) return { kind: 'refused', why: OTHER_FOLDER }
    try {
      return await watch.readMerge(hostOf($), merge.target)
    } catch (error) {
      return { kind: 'refused', why: error instanceof Error ? error.message : String(error) }
    }
  }
  const reading = await readIt()
  const at = await $.clock.now()
  await update($, merges, (list): MergeMark[] => list.map(one => (one.id === id ? { ...one, read: { at, reading } } : one)))
}

export const register: Register = (on, given) => {
  const options = optionsFrom(given)
  const watch = watchOf(options)
  // Set once a person is known to be there, or not. A session nobody watches asks GitHub nothing.
  let isOn = false
  let isUnattended = false

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'gate',
      description: "Show the branch's pull request in a pane: each job on its exact head, the reviews, and the merge line to copy",
    })
    isUnattended = !e.isInteractive
    // With nobody at the prompt there is nobody to draw for, so nothing is asked of GitHub.
    if (isUnattended) return started
    isOn = true
    void look($, watch, 'look')
    // This look is at the folder, with git. It asks GitHub only when something is due.
    $.clock.every(LOCAL_MS, () => void look($, watch, 'look'))
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    // The end of a turn alone asks GitHub nothing: only a branch that was sent, or a gh command, does.
    if (isOn && e.agentId === undefined) void look($, watch, 'turn')
    return done
  })

  on('command.run', { command: 'gate' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Gate', focus: true })
    void look($, watch, 'ask')
    return { text: opened.isPlaced ? 'Gate pane opened.' : `Gate pane is waiting: ${opened.reason}` }
  })

  // The model's own row, as it is kept: it holds the call before the tool runs, and reading it changes nothing.
  on('session.append', { door: 'response' }, async ($, e, next) => {
    const kept = await next(e)
    if (isUnattended) return kept
    for (const block of e.message.content) {
      if (block.type !== 'tool_use') continue
      const { id, name, input } = block as { id?: unknown; name?: unknown; input?: unknown }
      const command = bashOf(name, input)
      if (command === null) continue
      const merge = parseMerge(command)
      if (merge !== null || GH.test(command)) watch.heardGh(await $.clock.now())
      if (typeof id === 'string' && merge?.kind === 'target') void mark($, watch, id, merge, e.agentId !== undefined)
    }
    return kept
  })

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    await read($, minute)
    const { read: last } = await read($, view)
    const segment = segmentOf(last, options, await $.clock.now())
    return segment === null ? next(e) : next({ ...e, props: { ...e.props, modes: [...e.props.modes, segment] } })
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    await read($, minute)
    const { read: last, hidden } = await read($, view)
    if (e.props.hasSurvey || last === null) return next(e)
    const hide = (key: string) => () => update($, view, (current): View => ({ ...current, hidden: [...current.hidden, key].slice(-HIDDEN_KEPT) })).then(() => undefined)
    const { reading } = last
    const now = await $.clock.now()
    if (reading.kind === 'limited' && reading.number !== null) {
      const key = `limit ${reading.since}`
      return hidden.includes(key) ? next(e) : band($.ui.resolve(e), '?', limitedWords(reading.number, reading.until - now), hide(key))
    }
    if (reading.kind !== 'pull') return next(e)
    const { pull } = reading.evidence
    const moved = movedOf(pull)
    if (moved === null || hidden.includes(moved.key)) return next(e)
    return band($.ui.resolve(e), '!', movedWords(pull.ref.number, moved), hide(moved.key))
  })

  on('ui.render', { component: 'ToolUse', props: { tool: 'Bash' } }, async ($, e, next) => {
    const command = bashOf(e.props.tool, e.props.input)
    const merge = command === null ? null : parseMerge(command)
    if (merge === null) return next(e)
    const marked = (await read($, merges)).find(one => one.id === e.props.tool_use_id)
    const now = await $.clock.now()
    // A call with no reading is one that was sent before the mod was loaded, or one drawn just ahead of its reading.
    const none = e.props.isRunning ? { id: e.props.tool_use_id, askedAt: now, pin: null, read: null } : { why: 'it was not read when this was sent' }
    const known = merge.kind === 'unreadable' ? { why: merge.why } : (marked ?? none)
    const row = await next(e)
    const { Box } = $.ui.resolve(e)
    const frame = { width: e.viewport?.columns ?? 80, now, isReading: false, options }
    return (
      <Box flexDirection="column">
        {row}
        {mergeRow($.ui.resolve(e), known, frame)}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, minute)
    const { read: last } = await read($, view)
    const frame = { width: e.props.bodyColumns, now: await $.clock.now(), isReading: await read($, isReading), options }
    return pane(
      $.ui.resolve(e),
      last,
      {
        refresh: () => void look($, watch, 'ask'),
        copy: async text => {
          const copied = await $.ui.copy({ text })
          $.ui.toast(copied.isCopied ? 'Copied the merge line' : `Could not copy: ${copied.reason}`)
        },
      },
      frame,
    )
  })
}
