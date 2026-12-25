// The shared store's cleanup. Other sessions read and write the same store meanwhile, and some of them are still running.
import type { EngineInterface } from 'claude-code'

import { parseStored } from './model'

/** Sessions whose tally the shared store keeps, whatever their age. */
export const SESSIONS = 500
/** Past the cap, only a tally last written longer ago than this goes. */
export const AGE_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Removes the tallies that are both past the cap and older than `AGE_MS`, the one written longest ago first.
 *
 * Each is read again before it goes and removed at that version, so one its session has just written stays. A tally with
 * no time in it is given the present one, and ages from there. A value this version cannot read is left alone.
 *
 * Cleanups that overlap keep `SESSIONS` between them: each removes a tally only after it has met that many that rank
 * later, and every session ranks them alike. So none is removed in place of one that turns out to be gone or changed.
 */
export async function tidy($: Pick<EngineInterface, 'clock' | 'store'>, own: string, isLate: () => boolean): Promise<void> {
  const keys = await $.store.keys()
  if (keys.length <= SESSIONS) return
  const now = await $.clock.now()
  const met = await Promise.all(keys.map(async key => ({ key, value: await $.store.get(key) })))
  // Counted by what is still there: another cleanup may have removed some since the keys were listed.
  const extra = met.filter(({ value }) => value !== undefined).length - SESSIONS
  if (extra <= 0) return
  const untimed: { key: string; at: null }[] = []
  const old: { key: string; at: number }[] = []
  for (const { key, value } of met) {
    const stored = parseStored(value)
    if (stored === null) continue
    if (stored.at === null) untimed.push({ key, at: null })
    else if (now - stored.at > AGE_MS) old.push({ key, at: stored.at })
  }
  // The same order in every session, so two that clean up at once pick the same ones.
  old.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1))
  for (const { key, at } of [...old.slice(0, extra), ...untimed]) {
    // Left out only here: a pick made without it would reach one further than another session's.
    if (key === own) continue
    if (isLate()) return
    const { value, version } = await $.store.get(key, { isVersioned: true })
    if (isLate()) return
    const stored = parseStored(value)
    if (stored === null || stored.at !== at) continue
    if (at === null) await $.store.set(key, { ...stored.counts, at: now }, { ifVersion: version })
    else await $.store.delete(key, { ifVersion: version })
  }
}
