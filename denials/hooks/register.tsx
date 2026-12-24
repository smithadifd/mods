import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { DenialsLog, DenialsStored, DenialsTally } from '../types'
import { NOTHING, apply, checked, emptyLog, judged, judging, parseStored, segment, tally } from './model'
import type { Note } from './model'
import { drained, later, settles } from './queue'
import { draw } from './screen'
import { tidy } from './tidy'
import { watched } from './watch'

const PANE = 'denials'
/** How long the counts wait for what a session stored before a restart. Shorter than a job's limit, so the job goes on. */
const READ_MS = 2_000
/** How long a session's end waits for the last write. The engine gives every mod's hooks together 1.5 seconds there. */
const END_MS = 1_000
/** An unchanged tally is written again at a turn's end once it is older than this, so the cleanup, which goes by the time, can tell its session is running. */
const FRESH_MS = 24 * 60 * 60 * 1000
/** How often one save is tried. A try misses when the entry's version has changed since it was read, or when the store refuses the read or the write. */
const TRIES = 5
/** Shown when every try missed. */
const MISSED = "This session's tally was not stored: its entry in the store kept changing, or the store refused it."

// Change the tag when DenialsLog's fields change: it declines what an earlier version stored.
const log = atom({ plugin: 'denials', key: 'log' } as const, emptyLog(null), { shape: 'log-1' })

/** What this copy of the mod counted when it last wrote, or took over from the store at its start: see `mark`. */
let written = ''
/** The session whose turns have given the note already. */
let told = ''

/** A session's id and its counts in one text, to tell whether they have changed. */
function mark(sessionId: string, counts: DenialsTally): string {
  return sessionId + JSON.stringify(counts)
}

/** What the session had stored before a restart. A store that fails or does not answer in time says nothing, and is then not written to. */
async function before($: EngineInterface, sessionId: string): Promise<DenialsLog> {
  try {
    let stored: unknown
    const isRead = await settles($, READ_MS, $.store.get(sessionId).then(value => void (stored = value)))
    if (!isRead) return emptyLog(sessionId, NOTHING, false)
    if (stored === undefined) return emptyLog(sessionId)
    const earlier = parseStored(stored)
    if (earlier === null) return emptyLog(sessionId, NOTHING, false)
    const taken = emptyLog(sessionId, earlier.counts)
    written = mark(sessionId, tally(taken))
    return taken
  } catch {
    return emptyLog(sessionId, NOTHING, false)
  }
}

/** The running session's log. A session met for the first time starts from what it had stored before a restart. */
async function current($: EngineInterface): Promise<DenialsLog> {
  const sessionId = await $.session.id()
  const held = await read($, log)
  if (held.sessionId === sessionId) return held
  const fresh = await before($, sessionId)
  // Never over a log of the same session, which a newer job may have written meanwhile.
  await update($, log, was => (was.sessionId === sessionId ? was : fresh))
  return fresh
}

/** Takes a note into the record, after the verdict has gone back. */
function count($: EngineInterface, note: Note | null): void {
  if (note === null) return
  later($, async isLate => {
    const held = await current($)
    if (isLate() || apply(held, note) === held) return
    await update($, log, was => (was.sessionId === held.sessionId ? apply(was, note) : was))
  })
}

/**
 * Puts the session's counts, and nothing of any call, in the shared store under the session's id.
 *
 * The last save of a session writes also when nothing changed: an entry left with its old time could go to another
 * session's cleanup. Counts that are the ones this copy wrote last, or took over at its start, never replace the stored
 * ones, which another process of the same session may have raised: only the time is renewed.
 */
function save($: EngineInterface, isLast: boolean): void {
  later($, async isLate => {
    const held = await read($, log)
    const { sessionId } = held
    if (sessionId === null || !held.canStore) return
    const counts = tally(held)
    const text = mark(sessionId, counts)
    if (counts.denied + counts.asked === 0 && !written.startsWith(sessionId)) return
    // A try can meet a cleanup, or a write of ours that landed after its limit, and that one is older.
    for (let tries = 0; tries < TRIES; tries += 1) {
      try {
        const own = await $.store.get(sessionId, { isVersioned: true })
        const now = await $.clock.now()
        if (isLate()) return
        let stored: DenialsStored = { ...counts, at: now }
        // Another session's cleanup, or a person, may have removed the entry; then the counts go in again.
        if (text === written && own.value !== undefined) {
          const kept = parseStored(own.value)
          if (kept === null || (!isLast && kept.at !== null && now - kept.at <= FRESH_MS)) return
          stored = { ...kept.counts, at: now }
        }
        const { isSet } = await $.store.set(sessionId, stored, { ifVersion: own.version })
        if (isLate()) return
        if (!isSet) continue
        written = text
        // The store grew by one session, so this is the time to see whether it holds too many.
        if (own.value === undefined) later($, isTidyLate => tidy($, sessionId, isTidyLate))
        return
      } catch {
        if (isLate()) return
      }
    }
    // Once for all the turns of a session, and once more at its end.
    if (!isLast && told === sessionId) return
    if (!isLast) told = sessionId
    $.ui.log(MISSED)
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
    later($, async () => void (await current($)))
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const completed = await next(e)
    save($, false)
    return completed
  })

  on('session.end', async ($, e, next) => {
    const ended = await next(e)
    save($, true)
    // After either the process goes on under another session, which starts at zero.
    if (e.reason === 'clear' || e.reason === 'resume') {
      later($, async () => void (await update($, log, was => (was.sessionId === e.sessionId ? emptyLog(null) : was))))
    }
    await drained($, END_MS)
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
