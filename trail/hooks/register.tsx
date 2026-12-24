import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Trail, TrailPane, TrailTouch } from '../types'
import { loadedOf } from './loaded'
import { NO_TRAIL, addCounts, folderOf, mergeTouches, pathOf, placed, segmentOf, sift, without } from './model'
import type { Copy, RawTouch, Sifted } from './model'
import { draw } from './pane'

const PANE = 'trail'
/** How many folders are asked about at once. */
const ASK_AT_ONCE = 16

const NO_PANE: TrailPane = { isOpen: false, isReading: false, loaded: null, isLoadedFailed: false, open: [] }

// Change a tag when that value's fields change: it declines what an earlier version stored.
const trail = atom({ plugin: 'trail', key: 'trail' } as const, NO_TRAIL, { shape: 'trail-1' })
const pane = atom({ plugin: 'trail', key: 'pane' } as const, NO_PANE, { shape: 'pane-1' })

// Both can be rebuilt from the engine, so a reload may lose them.
const copies = new Map<string, Copy | null>()
const agentsRead = new Map<string, Sifted>()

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

async function agentRows($: EngineInterface, agentId: string): Promise<Sifted | null> {
  const known = agentsRead.get(agentId)
  if (known !== undefined) return known
  const rows: unknown = await $.session.messages({ agentId }).catch(() => null)
  if (!Array.isArray(rows)) return null
  const sifted = sift(rows)
  agentsRead.set(agentId, sifted)
  return sifted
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

type Gathered = Pick<Trail, 'files' | 'shell' | 'mainShell' | 'others' | 'unnamed' | 'unreadable' | 'agents' | 'agentsUnread' | 'unplaced'>

/** The main conversation's calls with those of its sub-agents, and of theirs, each path in its area. */
async function gather($: EngineInterface, main: Sifted, alsoAgents: readonly string[]): Promise<Gathered> {
  const parts: Sifted[] = [main]
  const met = new Set<string>()
  const waiting = [...main.agents, ...alsoAgents]
  let agentsUnread = 0
  for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
    if (met.has(id)) continue
    met.add(id)
    const found = await agentRows($, id)
    if (found === null) agentsUnread += 1
    else {
      parts.push(found)
      waiting.push(...found.agents)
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
  }
}

async function readTrail($: EngineInterface): Promise<void> {
  try {
    const session = await $.session.id()
    const { sifted, isPartial } = await mainRows($, session)
    const now = await gather($, sifted, await running($))
    await update($, trail, (before): Trail => ({
      ...now,
      session,
      earlier: before.session === session ? without(before.earlier, now.files) : [],
      compactions: before.session === session ? before.compactions : 0,
      isPartial,
      isFailed: false,
      readAt: Date.now(),
    }))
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

/** After a compaction: what the rows before it touched and the rows after it no longer hold becomes the earlier trail. */
function compacted($: EngineInterface, rowsBefore: Sifted, rowsAfter: Sifted): Promise<void> {
  return inTurn(async () => {
    const session = await $.session.id()
    const old = await gather($, rowsBefore, [])
    const now = await gather($, rowsAfter, await running($))
    await update($, trail, (before): Trail => {
      const isSame = before.session === session
      return {
        ...now,
        session,
        earlier: without(mergeTouches([isSame ? before.earlier : [], old.files]), now.files),
        compactions: (isSame ? before.compactions : 0) + 1,
        isPartial: false,
        isFailed: false,
        readAt: Date.now(),
      }
    })
    if ((await read($, pane)).isOpen) await readLoaded($)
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
    // Paths wait for a fresh answer on whether this drawing is stored off the machine.
    await update($, pane, before => ({ ...before, isOpen: true, isReading: true, loaded: null, isLoadedFailed: false }))
    agentsRead.clear()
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
    void compacted($, sift(e.messages), sift(done.messages))
    return done
  })

  on('session.end', { reason: ['clear', 'resume'] }, async ($, e, next) => {
    agentsRead.clear()
    await inTurn(async () => {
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

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) =>
    draw(
      $.ui.resolve(e),
      await read($, trail),
      await read($, pane),
      {
        refresh: async () => {
          agentsRead.clear()
          copies.clear()
          await update($, pane, before => ({ ...before, isReading: true }))
          await refresh($)
        },
        toggle: key => update($, pane, before => ({ ...before, open: before.open.includes(key) ? before.open.filter(one => one !== key) : [...before.open, key] })),
      },
      { width: e.props.bodyColumns, isGlance: e.props.placement === 'widget', now: Date.now() },
    ),
  )
}
