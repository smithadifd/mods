import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { MergeMark, Reading, View } from '../types'
import { band, mergeRow, pane } from './draw'
import { movedOf, segmentOf } from './judge'
import { parseMerge } from './merge'
import type { Merge } from './merge'
import { optionsFrom } from './options'
import { readGate, readTarget } from './read'

const PANE = 'gate'
/** A turn's end reads again only when the last read is at least this old. */
const TURN_GAP_MS = 15_000
const MARKS_KEPT = 50
const OTHER_FOLDER = 'a subagent sent it, and its folder may not be this one; name the pull request with --repo'

const NOTHING: View = { read: null, hidden: null }
// Change the tag when the fields change: it declines what an earlier version stored.
const view = atom({ plugin: 'gate', key: 'view' } as const, NOTHING, { shape: 'view-1' })
const isReading = atom({ plugin: 'gate', key: 'isReading' } as const, false)
const merges = atom({ plugin: 'gate', key: 'merges' } as const, [], { shape: 'merges-1' })

// Each read takes a number; a result older than the latest is dropped.
let reads = 0
let startedAt = Number.NEGATIVE_INFINITY

async function settle(work: Promise<Reading>): Promise<Reading> {
  try {
    return await work
  } catch (error) {
    return { kind: 'refused', why: error instanceof Error ? error.message : String(error) }
  }
}

async function refresh($: EngineInterface): Promise<void> {
  reads += 1
  const mine = reads
  startedAt = await $.clock.now()
  await update($, isReading, () => true)
  const reading = await settle(readGate($))
  const at = await $.clock.now()
  if (mine !== reads) return
  await update($, view, (current): View => ({ ...current, read: { at, reading } }))
  await update($, isReading, () => false)
}

/** The command of a Bash call that sends a merge, read by the mod's own grammar; null for every other call. */
function mergeIn(tool: unknown, input: unknown): Merge | null {
  if (tool !== 'Bash' || typeof input !== 'object' || input === null) return null
  const { command } = input as { command?: unknown }
  return typeof command === 'string' ? parseMerge(command) : null
}

/**
 * Reads the gate a merge names, live, at the moment the command is sent, and keeps it under the call's id. A
 * subagent may work in another folder, so its merge is read only when it names the repository itself.
 */
async function mark($: EngineInterface, id: string, merge: Merge & { kind: 'target' }, isSubagent: boolean): Promise<void> {
  const askedAt = await $.clock.now()
  const asked: MergeMark = { id, askedAt, pin: merge.pin, read: null }
  await update($, merges, (list): MergeMark[] => [...list.filter(one => one.id !== id), asked].slice(-MARKS_KEPT))
  const reading: Reading = isSubagent && merge.target.repo === null ? { kind: 'refused', why: OTHER_FOLDER } : await settle(readTarget($, merge.target))
  const at = await $.clock.now()
  await update($, merges, (list): MergeMark[] => list.map(one => (one.id === id ? { ...one, read: { at, reading } } : one)))
}

export const register: Register = (on, given) => {
  const options = optionsFrom(given)

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'gate',
      description: "Show the branch's pull request in a pane: each job on its exact head, the reviews, and the merge line to copy",
    })
    // With nobody at the prompt there is nobody to draw for, so nothing is asked of GitHub.
    if (!e.isInteractive) return started
    void refresh($)
    if (options.refreshMs > 0) $.clock.every(options.refreshMs, () => refresh($))
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    // A turn is when a head moves. A session that never read (nobody at the prompt) still does not.
    if (e.agentId === undefined && reads > 0 && (await $.clock.now()) - startedAt >= TURN_GAP_MS) void refresh($)
    return done
  })

  on('command.run', { command: 'gate' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Gate', focus: true })
    void refresh($)
    return { text: opened.isPlaced ? 'Gate pane opened.' : `Gate pane is waiting: ${opened.reason}` }
  })

  // The model's own row, as it is kept: it holds the call before the tool runs, and reading it changes nothing.
  on('session.append', { door: 'response' }, async ($, e, next) => {
    const kept = await next(e)
    for (const block of e.message.content) {
      if (block.type !== 'tool_use') continue
      const { id, name, input } = block as { id?: unknown; name?: unknown; input?: unknown }
      const merge = mergeIn(name, input)
      if (typeof id === 'string' && merge?.kind === 'target') void mark($, id, merge, e.agentId !== undefined)
    }
    return kept
  })

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const { read: last } = await read($, view)
    const segment = segmentOf(last, options, await $.clock.now())
    return segment === null ? next(e) : next({ ...e, props: { ...e.props, modes: [...e.props.modes, segment] } })
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { read: last, hidden } = await read($, view)
    if (e.props.hasSurvey || last === null || last.reading.kind !== 'pull') return next(e)
    const { pull } = last.reading.evidence
    const moved = movedOf(pull)
    if (moved === null || moved.key === hidden) return next(e)
    return band($.ui.resolve(e), pull.ref.number, moved, () => update($, view, (current): View => ({ ...current, hidden: moved.key })).then(() => undefined))
  })

  on('ui.render', { component: 'ToolUse', props: { tool: 'Bash' } }, async ($, e, next) => {
    const merge = mergeIn(e.props.tool, e.props.input)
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
    const { read: last } = await read($, view)
    const frame = { width: e.props.bodyColumns, now: await $.clock.now(), isReading: await read($, isReading), options }
    return pane(
      $.ui.resolve(e),
      last,
      {
        refresh: () => void refresh($),
        copy: async text => {
          const copied = await $.ui.copy({ text })
          $.ui.toast(copied.isCopied ? 'Copied the merge line' : `Could not copy: ${copied.reason}`)
        },
      },
      frame,
    )
  })
}
