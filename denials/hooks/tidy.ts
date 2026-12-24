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
 */
export async function tidy($: Pick<EngineInterface, 'clock' | 'store'>, own: string, isLate: () => boolean): Promise<void> {
  const keys = await $.store.keys()
  const extra = keys.length - SESSIONS
  if (extra <= 0) return
  const now = await $.clock.now()
  const met = await Promise.all(keys.filter(key => key !== own).map(async key => ({ key, stored: parseStored(await $.store.get(key)) })))
  const untimed: string[] = []
  const old: { key: string; at: number }[] = []
  for (const { key, stored } of met) {
    if (stored === null) continue
    if (stored.at === null) untimed.push(key)
    else if (now - stored.at > AGE_MS) old.push({ key, at: stored.at })
  }
  // The same order in every session, so two that clean up at once pick the same ones.
  old.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1))
  for (const key of [...old.slice(0, extra).map(one => one.key), ...untimed]) {
    if (isLate()) return
    const { value, version } = await $.store.get(key, { isVersioned: true })
    const stored = parseStored(value)
    if (stored === null) continue
    if (stored.at === null) await $.store.set(key, { ...stored.counts, at: now }, { ifVersion: version })
    else if (now - stored.at > AGE_MS) await $.store.delete(key, { ifVersion: version })
  }
}
