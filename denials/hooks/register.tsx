import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { DenialsLog } from '../types'
import { NOTHING, apply, checked, emptyLog, judged, judging, parseTally, segment, tally } from './model'
import type { Note } from './model'
import { draw } from './screen'
import { watched } from './watch'

const PANE = 'denials'
/** Sessions whose tally the shared store keeps; past it the ones stored first go. */
const SESSIONS = 500

// Change the tag when DenialsLog's fields change: it declines what an earlier version stored.
const log = atom({ plugin: 'denials', key: 'log' } as const, emptyLog(null), { shape: 'log-1' })

// One job at a time, in the order the verdicts came. A job that fails is dropped, and nothing that decides waits on this.
let queue: Promise<void> = Promise.resolve()

function later(job: () => Promise<void>): void {
  queue = queue.then(job).catch(() => undefined)
}

/** The running session's log. A session met for the first time starts from what it had stored before a restart. */
async function current($: EngineInterface): Promise<DenialsLog> {
  const sessionId = await $.session.id()
  const held = await read($, log)
  if (held.sessionId === sessionId) return held
  let fresh: DenialsLog
  try {
    const stored = await $.store.get(sessionId)
    const earlier = stored === undefined ? NOTHING : parseTally(stored)
    fresh = emptyLog(sessionId, earlier ?? NOTHING, earlier !== null)
  } catch {
    fresh = emptyLog(sessionId, NOTHING, false)
  }
  await update($, log, () => fresh)
  return fresh
}

/** Takes a note into the record, after the verdict has gone back. */
function count($: EngineInterface, note: Note | null): void {
  if (note === null) return
  later(async () => {
    const held = await current($)
    if (apply(held, note) !== held) await update($, log, was => apply(was, note))
  })
}

/** What this copy of the mod wrote last: the session's id, then its counts. */
let written = ''

/** Puts the session's counts, and nothing of any call, in the shared store under the session's id. */
function save($: EngineInterface): void {
  later(async () => {
    const held = await read($, log)
    if (held.sessionId === null || !held.canStore) return
    const counts = tally(held)
    const text = held.sessionId + JSON.stringify(counts)
    if (text === written) return
    if (counts.denied + counts.asked === 0 && !written.startsWith(held.sessionId)) return
    await $.store.set(held.sessionId, counts)
    written = text
    const sessions = await $.store.keys()
    for (const old of sessions.slice(0, Math.max(0, sessions.length - SESSIONS))) {
      if (old !== held.sessionId) await $.store.delete(old)
    }
  })
}

export const register: Register = on => {
  // Neither of these two has a `.catch`: a failure here must leave the engine's verdict standing, never answer one.
  on('tool.check', ($, e, next) =>
    watched(
      () => next(e),
      () => undefined,
      verdict => count($, checked(e, verdict, next.origin, Date.now())),
    ),
  )

  on('tool.judge', ($, e, next) =>
    watched(
      () => next(e),
      () => count($, judging(e, next.origin)),
      verdict => count($, judged(e, verdict, next.origin, Date.now())),
    ),
  )

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'denials',
      description: 'Show the tool calls that were denied or asked about in this session, each with its reason',
    })
    later(async () => void (await current($)))
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const completed = await next(e)
    save($)
    return completed
  })

  on('session.end', async ($, e, next) => {
    const ended = await next(e)
    save($)
    // After either the process goes on under another session, which starts at zero.
    if (e.reason === 'clear' || e.reason === 'resume') later(async () => void (await update($, log, () => emptyLog(null))))
    await queue
    return ended
  })

  on('command.run', { command: 'denials' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Denials', focus: true })
    return { text: opened.isPlaced ? 'Denials pane opened.' : `Denials pane is waiting: ${opened.reason}` }
  })

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const label = segment(tally(await read($, log)))
    return label === null ? next(e) : next({ ...e, props: { ...e.props, modes: [...e.props.modes, label] } })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) =>
    draw($.ui.resolve(e), await read($, log), { columns: e.props.bodyColumns, isGlance: e.props.placement === 'widget' }),
  )
}
