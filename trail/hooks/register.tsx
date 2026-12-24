import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Trail, TrailPane, TrailTouch } from '../types'
import { isKeptHere, loadedOf } from './loaded'
import { NO_TRAIL, addCounts, folderOf, mergeTouches, pathOf, placed, segmentOf, sift, without } from './model'
import type { Copy, RawTouch, Sifted } from './model'
import { draw, hasPaths } from './pane'

const PANE = 'trail'
/** How many folders are asked about at once. */
const ASK_AT_ONCE = 16
/** The engine gives at most this many rows of a sub-agent's conversation, the newest, and does not say it cut. */
const MOST_ROWS = 4096
/** How often in a row a sub-agent may refuse its rows before it is left alone. */
const MOST_REFUSALS = 3
/** How long a drawing waits for the engine's word that it stays on this machine, in milliseconds. */
const ANSWER_WITHIN = 1000

const NO_PANE: TrailPane = { isOpen: false, isReading: false, loaded: null, isLoadedFailed: false, open: [] }

// Change a tag when that value's fields change: it declines what an earlier version stored.
const trail = atom({ plugin: 'trail', key: 'trail' } as const, NO_TRAIL, { shape: 'trail-2' })
const pane = atom({ plugin: 'trail', key: 'pane' } as const, NO_PANE, { shape: 'pane-2' })

/** What a sub-agent's rows came to; `isCut` when older ones may be missing. */
type AgentRows = { sifted: Sifted; isCut: boolean }

// All can be rebuilt from the engine, so a reload may lose them.
const copies = new Map<string, Copy | null>()
const agentsRead = new Map<string, AgentRows>()
/** How often in a row each sub-agent's rows were refused. */
const agentsRefused = new Map<string, number>()

function forgetAgents(): void {
  agentsRead.clear()
  agentsRefused.clear()
}

/** Reads run one after another, so a compaction and the end of a turn cannot overwrite each other. */
let last: Promise<void> = Promise.resolve()
function inTurn(job: () => Promise<void>): Promise<void> {
  last = last.then(job).catch(() => undefined)
  return last
}

/** The rows of the running session since its last compaction, sifted at once: the rows themselves are not kept. */
async function mainRows($: EngineInterface, id: string): Promise<{ sifted: Sifted; isPartial: boolean }> {
  const all: unknown = await $.session.messages({ id }).catch(() => null)
  if (Array.isArray(all)) return { sifted: sift(all), isPartial: false }
  // The engine gave no whole list. The newest rows are better than none, and the trail says it is partial.
  return { sifted: sift(await $.session.messages()), isPartial: true }
}

async function agentRows($: EngineInterface, agentId: string): Promise<AgentRows | null> {
  const known = agentsRead.get(agentId)
  if (known !== undefined) return known
  const refusals = agentsRefused.get(agentId) ?? 0
  if (refusals >= MOST_REFUSALS) return null
  const rows: unknown = await $.session.messages({ agentId }).catch(() => null)
  if (!Array.isArray(rows)) {
    agentsRefused.set(agentId, refusals + 1)
    return null
  }
  const found = { sifted: sift(rows), isCut: rows.length >= MOST_ROWS }
  agentsRead.set(agentId, found)
  agentsRefused.delete(agentId)
  return found
}

/** The sub-agents running now, by id: one started before a compaction is in no row after it. */
async function running($: EngineInterface): Promise<string[]> {
  const agents = await $.agent.list().catch(() => [])
  return agents.filter(one => one.taskStatus === 'running').map(one => one.id)
}

/** The working copy each path sits in, by the path asked about; `failed` counts the questions that got no answer. */
async function copiesOf($: EngineInterface, asked: readonly string[]): Promise<number> {
  const fresh = [...new Set(asked)].filter(path => !copies.has(path))
  let failed = 0
  for (let start = 0; start < fresh.length; start += ASK_AT_ONCE) {
    await Promise.all(
      fresh.slice(start, start + ASK_AT_ONCE).map(async path => {
        try {
          const copy = await $.vcs.detect({ path })
          const root = copy === null ? null : pathOf(copy.root)
          copies.set(path, copy === null || root === null ? null : { root, main: pathOf(copy.mainRoot) ?? root })
        } catch {
          failed += 1
        }
      }),
    )
  }
  return failed
}

/** The path to ask about: a file's folder, or a searched place itself, which may be the repository's own root. */
function askedFor(touch: RawTouch): string {
  return touch.kinds.length === 1 && touch.kinds[0] === 'searched' ? touch.path : folderOf(touch.path)
}

type Gathered = Pick<Trail, 'files' | 'shell' | 'mainShell' | 'others' | 'unnamed' | 'unreadable' | 'agents' | 'agentsUnread' | 'unplaced' | 'isPartial'>

/** The main conversation's calls with those of its sub-agents, and of theirs, each path in its area. */
async function gather($: EngineInterface, main: Sifted, alsoAgents: readonly string[]): Promise<Gathered> {
  const parts: Sifted[] = [main]
  const met = new Set<string>()
  const waiting = [...main.agents, ...alsoAgents]
  let agentsUnread = 0
  let isPartial = false
  for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
    if (met.has(id)) continue
    met.add(id)
    const found = await agentRows($, id)
    if (found === null) agentsUnread += 1
    else {
      parts.push(found.sifted)
      waiting.push(...found.sifted.agents)
      if (found.isCut) isPartial = true
    }
  }
  const root = pathOf(await $.session.root().catch(() => null))
  const unplaced = await copiesOf($, parts.flatMap(part => part.touches.map(askedFor)))
  const place = (touch: RawTouch, isAgentOnly: boolean): TrailTouch => ({ ...touch, isAgentOnly, ...placed(touch.path, copies.get(askedFor(touch)) ?? null, root) })
  const sum = (field: 'shell' | 'unnamed' | 'unreadable'): number => parts.reduce((total, part) => total + part[field], 0)
  return {
    files: mergeTouches(parts.map((part, index) => part.touches.map(touch => place(touch, index > 0)))),
    shell: sum('shell'),
    mainShell: main.shell,
    others: addCounts(parts.map(part => part.others)),
    unnamed: sum('unnamed'),
    unreadable: sum('unreadable'),
    agents: parts.length - 1,
    agentsUnread,
    unplaced,
    isPartial,
  }
}

/** Whether the trail is this session's; one that names no session yet belongs to whichever asks first. */
function isOf(before: Trail, session: string): boolean {
  return before.session === null || before.session === session
}

async function readTrail($: EngineInterface): Promise<void> {
  try {
    const session = await $.session.id()
    const { sifted, isPartial } = await mainRows($, session)
    const now = await gather($, sifted, await running($))
    await update($, trail, (before): Trail => {
      const known = isOf(before, session) ? before : NO_TRAIL
      return {
        ...now,
        session,
        earlier: without(known.earlier, now.files),
        compactions: known.compactions,
        isPartial: isPartial || now.isPartial,
        isEarlierPartial: known.isEarlierPartial,
        isFailed: false,
        readAt: Date.now(),
      }
    })
  } catch {
    // The last good list stays. The reason is not drawn: an engine's message may name a session or a path.
    await update($, trail, before => ({ ...before, isFailed: true }))
  }
}

async function readLoaded($: EngineInterface): Promise<void> {
  try {
    // `summary` estimates on this machine and sends no request.
    const usage = await $.session.usage({ breakdown: 'summary' })
    const loaded = loadedOf(usage.context.breakdown)
    await update($, pane, before => ({ ...before, loaded, isLoadedFailed: false }))
  } catch {
    await update($, pane, before => ({ ...before, loaded: null, isLoadedFailed: true }))
  }
}

function refresh($: EngineInterface): Promise<void> {
  return inTurn(async () => {
    const { isOpen } = await read($, pane)
    await readTrail($)
    if (!isOpen) return
    await readLoaded($)
    await update($, pane, before => ({ ...before, isReading: false }))
  })
}

/** The trail after a compaction whose rows could not be read: what was known of the files before it, and a word that some are missing. */
function missed(before: Trail, session: string | null): Trail {
  const known = session === null || isOf(before, session) ? before : NO_TRAIL
  return {
    ...NO_TRAIL,
    session: session ?? known.session,
    earlier: mergeTouches([known.earlier, known.files]),
    compactions: known.compactions + 1,
    isEarlierPartial: true,
    isFailed: true,
    readAt: known.readAt,
  }
}

/**
 * After a compaction: what the rows before it touched and the rows after it no longer hold becomes the earlier trail.
 * The rows are looked at in here, never in the hook: the compaction is done, whatever they hold.
 */
function compacted($: EngineInterface, rowsBefore: unknown, rowsAfter: unknown): Promise<void> {
  return inTurn(async () => {
    const session = await $.session.id().catch(() => null)
    try {
      if (session === null) throw new Error('no session id')
      const old = await gather($, sift(rowsBefore), [])
      const now = await gather($, sift(rowsAfter), await running($))
      const isOldPartial = old.isPartial || old.agentsUnread > 0 || old.unreadable > 0
      await update($, trail, (before): Trail => {
        const known = isOf(before, session) ? before : NO_TRAIL
        return {
          ...now,
          session,
          earlier: without(mergeTouches([known.earlier, old.files]), now.files),
          compactions: known.compactions + 1,
          isEarlierPartial: known.isEarlierPartial || isOldPartial,
          isFailed: false,
          readAt: Date.now(),
        }
      })
    } catch {
      await update($, trail, before => missed(before, session))
    }
    if ((await read($, pane)).isOpen) await readLoaded($)
  })
}

/**
 * Whether the engine says, now, that what is drawn stays on this machine. Asked for each drawing and kept nowhere: an
 * earlier answer says nothing about this drawing. A refusal, an unknown and a slow answer all mean no.
 */
function staysHere($: EngineInterface): Promise<boolean> {
  return new Promise(resolve => {
    const late = $.clock.after(ANSWER_WITHIN, () => resolve(false))
    void $.session
      .usage({ breakdown: 'summary' })
      .then(usage => isKeptHere(usage.context.breakdown))
      .catch(() => false)
      .then(isHere => {
        late.cancel()
        resolve(isHere)
      })
  })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'trail',
      description: 'Show what this session has loaded, and from where, in a pane',
    })
    return started
  })

  on('command.run', { command: 'trail' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Trail', focus: true })
    await update($, pane, before => ({ ...before, isOpen: true, isReading: true, loaded: null, isLoadedFailed: false }))
    forgetAgents()
    void refresh($)
    return { text: opened.isPlaced ? 'Trail pane opened.' : 'The trail pane opens once there is room for it.' }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    await update($, pane, before => ({ ...before, isOpen: false }))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    // A sub-agent's calls are read again with the main turn that follows its end.
    if (e.agentId !== undefined) agentsRead.delete(e.agentId)
    else void refresh($)
    return done
  })

  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    // A precomputed summary installs nothing, a sub-agent's compaction is its own, and a skip changed nothing.
    if (e.trigger === 'precompute' || e.agentId !== undefined || done.skip !== undefined) return done
    void compacted($, e.messages, done.messages)
    return done
  })

  on('session.end', { reason: ['clear', 'resume'] }, async ($, e, next) => {
    await inTurn(async () => {
      // In here, so that a read still under way cannot fill them again.
      forgetAgents()
      copies.clear()
      await update($, trail, () => NO_TRAIL)
      await update($, pane, before => ({ ...before, loaded: null, open: [] }))
    })
    return next(e)
  })

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const segment = segmentOf(await read($, trail))
    if (segment === '') return next(e)
    return next({ ...e, props: { ...e.props, modes: [...e.props.modes, segment] } })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const held = await read($, trail)
    const now = await read($, pane)
    const isGlance = e.props.placement === 'widget'
    // The last thing asked before drawing, and only where a path would be drawn.
    const isPathDrawn = !isGlance && hasPaths(held, now) && (await staysHere($))
    return draw(
      $.ui.resolve(e),
      held,
      now,
      {
        refresh: async () => {
          forgetAgents()
          copies.clear()
          await update($, pane, before => ({ ...before, isReading: true }))
          await refresh($)
        },
        toggle: key => update($, pane, before => ({ ...before, open: before.open.includes(key) ? before.open.filter(one => one !== key) : [...before.open, key] })),
      },
      { width: e.props.bodyColumns, isGlance, isPathDrawn, now: Date.now() },
    )
  })
}
