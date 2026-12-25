import type { Evidence, Found, Known, Local, Reading, Seen, Stamped } from '../types'
import { Limit, pauseAfter } from './limits'
import type { Pause } from './limits'
import type { Target } from './merge'
import { agedAfter, staleAfter } from './judge'
import type { Options } from './options'
import { checksOf, localOf, readDistance, readEvidence, readFolder, readPull, readReset, readRuns, readTarget, unreadEvidence } from './read'
import type { Folder, Run } from './read'
import { dropClaim, headOf, loadPause, loadShared, prune, savePause, saveShared, takeClaim } from './shared'
import type { Spot, Store } from './shared'

/** How often the folder is looked at with git, which asks GitHub nothing. Every question to GitHub starts from such a look. */
export const LOCAL_MS = 30_000
/** A question this close to its time is asked now, since the next look is half a minute away. */
const SLACK_MS = 5_000
/** Two presses, or a press just after a reading, make one reading. */
const PRESS_GAP_MS = 10_000
/** After the head moved, checks are still being added for a while; an ended list may then not be the whole one. */
const SETTLE_MS = 10 * 60_000
/** A `gh` command is taken to have ended this long after it was sent, or at the end of the turn. */
const GH_ENDED_MS = 30_000
/** How soon to look again while another session is reading. */
const CLAIM_LOOK_MS = 5_000
/** The short list leaves out a workflow run that has no job yet, so after this many questions the runs are asked for instead. */
const LOOKS_PER_RUNS = 3

const SENT = 'the branch has moved since the last reading, and GitHub has not been seen to show the new commit yet'

/** What the watch needs of the engine, and what it hands back. */
export type Host = {
  now: () => Promise<number>
  after: (ms: number, fn: () => void) => void
  run: Run
  store: Store
  show: (read: Stamped | null) => Promise<void>
  busy: (isReading: boolean) => Promise<void>
}

/** `look` is a look at the folder, which asks GitHub only when something is due; `ask` is the person's own wish to read. */
export type Why = 'look' | 'turn' | 'ask'

export type Watch = {
  look: (host: Host, why: Why) => Promise<void>
  /** Says that a `gh` command was sent in this session. It may have changed the pull request once it ended. */
  heardGh: (now: number) => void
  /** Reads the gate of a merge command, live and in full, unless GitHub's limit has everybody waiting. */
  readMerge: (host: Host, target: Target) => Promise<Reading>
}

type Refusal = { at: number; why: string; count: number; nextAt: number }
/** Something happened that only a reading made at `since` or later can answer. */
type Wanted = { since: number; gapMs: number; isFull: boolean }
type Asked = { kind: 'refused'; why: string } | { kind: 'found'; found: Found; isChanged: boolean; isPullRead: boolean }

function isWhole(evidence: Evidence): boolean {
  return evidence.checks.known && evidence.statuses.known && evidence.runs.known
}

function isEnded(list: Known<{ status: string }[]>): boolean {
  return !list.known || list.value.every(one => one.status === 'completed')
}

/** Asks GitHub: one question where a reading stands to compare with, else everything about the head. */
async function askGitHub(run: Run, branch: string, seen: Seen | null, isFull: boolean): Promise<Asked> {
  const before = !isFull && seen !== null && seen.found.kind === 'pull' && seen.found.evidence.pull.state === 'open' && isWhole(seen.found.evidence) ? seen.found.evidence : null
  if (before !== null && seen !== null && !before.isSummary && isEnded(before.checks) && isEnded(before.statuses) && seen.looks >= (isEnded(before.runs) ? LOOKS_PER_RUNS : 1)) {
    const runs = await readRuns(run, before.pull)
    if (JSON.stringify(runs) === JSON.stringify(before.runs)) return { kind: 'found', found: seen.found, isChanged: false, isPullRead: false }
    return askGitHub(run, branch, null, true)
  }

  const answer = await readPull(run, branch)
  if (answer.kind === 'refused') return answer
  if (answer.kind !== 'pull') return { kind: 'found', found: answer, isChanged: seen?.found.kind !== answer.kind, isPullRead: true }
  const { pull, summary } = answer
  const found = (evidence: Evidence, isChanged: boolean): Asked => ({ kind: 'found', found: { kind: 'pull', evidence }, isChanged, isPullRead: true })
  if (pull.state !== 'open') return found(unreadEvidence(pull), true)
  if (before !== null && before.pull.url === pull.url && before.pull.head === pull.head) {
    if (summary.text === before.summary && !(before.isSummary && !summary.isRunning)) return found({ ...before, pull }, false)
    if (summary.isRunning) {
      return found({ ...before, pull, checks: { known: true, value: checksOf(summary, before.runs) }, statuses: { known: true, value: [] }, summary: summary.text, isSummary: true }, true)
    }
  }
  return found(await readEvidence(run, pull, summary.text), true)
}

/** The gate of the session's branch: what GitHub last said of it, and when to ask again. One for each session. */
export function watchOf(options: Options): Watch {
  const { slowMs } = options
  const quickMs = agedAfter(options)

  let folder: Folder | null = null
  let seen: Seen | null = null
  /** The folder knows a newer head than the one `seen` is about: from then on `seen` is not drawn. */
  let isOld = false
  let sentAt = Number.NEGATIVE_INFINITY
  let refusal: Refusal | null = null
  let pause: Pause | null = null
  /** Nothing GitHub said up to this moment is drawn again: it refused then. */
  let refusedAt = Number.NEGATIVE_INFINITY
  /** The last refusal for each host, from the moment it came: the pause it leads to waits for GitHub to name a time. */
  const refusals = new Map<string, Promise<Pause>>()
  let wanted: Wanted | null = null
  let askedAt = Number.NEGATIVE_INFINITY
  let ghAt: number | null = null
  let number: number | null = null
  let claim: { spot: Spot; version: number } | null = null
  let isWaiting = false
  let hasTimer = false
  let hasPruned = false
  let distance: { key: string; local: Local } | null = null
  let shown = ''
  let isBusy = false

  // Each look takes a number. What an older one brings home after a newer one started is dropped.
  let looks = 0
  let underWay = 0

  const spotOf = (one: Folder): Spot | null => (one.place === null ? null : { ...one.place, branch: one.branch })

  async function show(host: Host, read: Stamped | null): Promise<void> {
    const text = JSON.stringify(read)
    if (text === shown) return
    shown = text
    await host.show(read)
  }

  async function busy(host: Host, isReading: boolean): Promise<void> {
    if (isReading === isBusy) return
    isBusy = isReading
    await host.busy(isReading)
  }

  /** Hands on what stands now, a pull request with the folder's own commit against it. */
  async function draw(host: Host, mine: number): Promise<void> {
    let read: Stamped | null = null
    if (pause !== null && seen === null && refusedAt === pause.since) {
      read = { at: pause.since, reading: { kind: 'limited', why: pause.why, since: pause.since, until: pause.until, number } }
    } else if (seen === null) {
      read = refusal === null ? null : { at: refusal.at, reading: { kind: 'refused', why: refusal.why } }
    } else if (isOld) {
      read = { at: seen.at, reading: { kind: 'refused', why: SENT } }
    } else if (seen.found.kind !== 'pull') {
      read = { at: seen.at, reading: seen.found }
    } else {
      const { evidence } = seen.found
      number = evidence.pull.state === 'open' ? evidence.pull.ref.number : null
      let local: Local | null = null
      if (folder !== null && evidence.pull.state === 'open') {
        const key = `${evidence.pull.head} ${folder.head} ${folder.branch}`
        local = distance?.key === key ? distance.local : await localOf(host.run, evidence.pull, folder)
        // Where git could not compare, a fetch may let it, so that is asked again at the next look.
        distance = local.ahead === null ? null : { key, local }
      }
      read = { at: seen.at, reading: { kind: 'pull', evidence: { ...evidence, local } } }
    }
    if (mine === looks) await show(host, read)
  }

  function isMoving(one: Seen, evidence: Evidence, now: number): boolean {
    const isSettling = one.movedAt !== null && now - one.movedAt < SETTLE_MS
    // GitHub works out whether it can merge only once it is asked, and says UNKNOWN until then.
    return isSettling || evidence.isSummary || evidence.pull.mergeState === 'UNKNOWN' || !isEnded(evidence.checks) || !isEnded(evidence.statuses) || !isEnded(evidence.runs)
  }

  /** How long after the last question the next one is due; null when the timer is off. */
  function paceOf(one: Seen, now: number): number | null {
    if (slowMs === 0) return null
    if (one.found.kind !== 'pull' || one.found.evidence.pull.state !== 'open') return slowMs
    // A part that keeps being refused takes a full reading each time, so that many questions' worth of time passes first.
    if (one.failures > 0) return slowMs * Math.min(4, 2 ** (one.failures - 1))
    if (options.runningMs === 0 || !isMoving(one, one.found.evidence, now)) return slowMs
    // A check that hangs for hours is asked about less and less, down to the slow interval.
    return Math.min(slowMs, Math.max(options.runningMs, (now - one.changedAt) / 5))
  }

  function isDue(now: number): boolean {
    if (wanted !== null) return now >= Math.max(askedAt, seen?.askedAt ?? askedAt) + wanted.gapMs - SLACK_MS
    if (seen === null) return refusal === null || (slowMs > 0 && now >= refusal.nextAt - SLACK_MS)
    const pace = paceOf(seen, now)
    return pace !== null && now >= seen.askedAt + pace - SLACK_MS
  }

  /** Whether the folder saw commits on this branch's remote that `head` lacks: GitHub, or the reading, is then behind. */
  async function isPassed(host: Host, one: Folder, head: string): Promise<boolean> {
    if (one.sent.includes(head)) return false
    const each = await Promise.all(one.sent.map(ours => readDistance(host.run, head, ours)))
    return each.some(({ ahead }) => ahead !== null && ahead > 0)
  }

  /** Takes what another session read, when it is newer and not of a head this folder knows to be old. */
  async function adopt(host: Host, spot: Spot, one: Folder, now: number, mine: number): Promise<void> {
    const stored = await loadShared(host.store, spot, now, staleAfter(options))
    if (stored === null || stored.at <= refusedAt || (seen !== null && stored.askedAt <= seen.askedAt)) return
    const head = headOf(stored)
    if (stored.at < sentAt && head === null) return
    const isLongSince = sentAt !== Number.NEGATIVE_INFINITY && stored.at >= sentAt + SETTLE_MS
    if (!isLongSince && head !== null && (await isPassed(host, one, head))) return
    if (mine !== looks) return
    seen = stored
    isOld = false
    refusal = null
    if (pause !== null && now >= pause.until) pause = null
    if (wanted !== null && stored.at >= wanted.since) wanted = null
  }

  /** Notes what git says now: another branch, or a branch that was sent or fetched since the last look. */
  function note(next: Folder, now: number): void {
    const last = folder
    folder = next
    if (last === null || last.branch !== next.branch || last.remotes !== next.remotes) {
      if (last !== null) wanted = wanted?.isFull === true ? wanted : null
      seen = null
      refusal = null
      isOld = false
      number = null
      sentAt = Number.NEGATIVE_INFINITY
      // With the timer off nothing would follow up on another session's older reading, so it has to be a fresh one.
      if (slowMs === 0) wanted ??= { since: now - quickMs, gapMs: 0, isFull: false }
      return
    }
    const head = headOf(seen)
    if (head !== null && next.sent.includes(head)) {
      isOld = false
      return
    }
    if (next.sent.length === 0 || next.sent.join() === last.sent.join()) return
    isOld = head !== null
    sentAt = now
    wanted = { since: now, gapMs: PRESS_GAP_MS, isFull: wanted?.isFull ?? false }
  }

  /** The last pause for that host, over or not, as the store or this session knows it. */
  async function pauseOf(host: Host, at: string, now: number): Promise<Pause | null> {
    return (await loadPause(host.store, at, now)) ?? (pause?.host === at ? pause : null)
  }

  /**
   * Everybody waits: GitHub's limit is the account's, so the other sessions are told as well. The pause begins now, at
   * the refusal, so that an answer still on its way was asked for before it.
   */
  function stop(host: Host, limit: Limit, at: string): Promise<Pause> {
    const next = startPause(host, limit, at)
    refusals.set(at, next)
    return next
  }

  async function startPause(host: Host, limit: Limit, at: string): Promise<Pause> {
    const now = await host.now()
    const before = await pauseOf(host, at, now)
    const reset = limit.kind === 'hourly' && at !== '' ? await readReset(host.run, at, limit.from, now) : null
    const next = pauseAfter(before, at, limit.message, reset, now)
    if (at !== '') await savePause(host.store, at, next)
    return next
  }

  /** Drops all that was read before the pause, so that nothing green outlives GitHub's refusal. */
  function wait(next: Pause): void {
    pause = next
    refusedAt = next.since
    seen = null
    refusal = null
    isOld = false
    wanted = null
  }

  async function step(host: Host, mine: number, now: number): Promise<void> {
    const found = await readFolder(host.run)
    if (mine !== looks) return
    if (found.kind === 'reading') return show(host, { at: now, reading: found.reading })
    note(found.folder, now)
    const here = found.folder
    const spot = spotOf(here)

    const place = here.place?.host ?? ''
    const others = place === '' ? null : await loadPause(host.store, place, now)
    if (mine !== looks) return
    const stands = others !== null && (pause === null || others.since > pause.since) ? others : pause
    if (stands !== null && stands.host === place && now < stands.until) {
      if (seen !== null || refusedAt !== stands.since) wait(stands)
      wanted = null
      return draw(host, mine)
    }
    if (spot !== null) await adopt(host, spot, here, now, mine)
    if (mine !== looks) return
    if (!isDue(now)) return draw(host, mine)

    if (spot !== null && claim === null) {
      const got = await takeClaim(host.store, spot, now)
      if (got.kind === 'taken') {
        claim = { spot, version: got.version }
        // Another session may have finished between the look at its reading and the claim.
        await adopt(host, spot, here, now, mine)
        if (mine !== looks) return
        if (!isDue(now)) return draw(host, mine)
      }
      if (mine !== looks) return
      if (got.kind === 'held') {
        isWaiting = true
        if (!hasTimer) {
          hasTimer = true
          host.after(CLAIM_LOOK_MS, () => {
            hasTimer = false
            void look(host, 'look')
          })
        }
        return draw(host, mine)
      }
    }
    await draw(host, mine)
    await readNow(host, mine, here, spot)
  }

  async function readNow(host: Host, mine: number, here: Folder, spot: Spot | null): Promise<void> {
    const at = await host.now()
    askedAt = at
    const before = seen
    const isFull = wanted?.isFull === true || before === null || at - before.at > staleAfter(options)
    await busy(host, true)
    let asked: Asked
    try {
      asked = await askGitHub(host.run, here.branch, before, isFull)
    } catch (error) {
      if (!(error instanceof Limit)) throw error
      wait(await stop(host, error, here.place?.host ?? ''))
      return draw(host, looks)
    }
    if (mine !== looks) return
    // A merge command's own reading may have run into the limit meanwhile.
    if (at <= refusedAt) return draw(host, mine)

    if (asked.kind === 'refused') return refuse(host, mine, at, asked.why)
    const head = asked.found.kind === 'pull' ? asked.found.evidence.pull.head : null
    const isOpen = asked.found.kind === 'pull' && asked.found.evidence.pull.state === 'open'
    const isBehind = isOpen && head !== null && (await isPassed(host, here, head))
    if (mine !== looks) return
    refusal = null
    if (pause !== null) {
      if (pause.host !== '') await savePause(host.store, pause.host, null)
      pause = null
    }
    const hasMoved = before !== null && headOf(before) !== head
    const isPart = asked.found.kind === 'pull' && asked.found.evidence.pull.state === 'open' && !isWhole(asked.found.evidence)
    seen = {
      found: asked.found,
      at: asked.isPullRead || before === null ? at : before.at,
      askedAt: at,
      changedAt: asked.isChanged || before === null ? at : before.changedAt,
      movedAt: hasMoved ? at : (before?.movedAt ?? null),
      looks: asked.isPullRead && !asked.isChanged && before !== null ? before.looks + 1 : 0,
      failures: isPart ? (before?.failures ?? 0) + 1 : 0,
    }
    if (wanted !== null && wanted.since <= at) wanted = null
    // For a moment after a branch was sent GitHub can still name a head from before. That is not drawn or shared. After
    // ten minutes GitHub is believed all the same: the branch may have been set back there.
    if (isBehind && sentAt === Number.NEGATIVE_INFINITY) sentAt = at
    if (isOpen && (isBehind || (isOld && !hasMoved)) && at - sentAt < SETTLE_MS) {
      isOld = true
      if (slowMs > 0) wanted = { since: at + 1, gapMs: quickMs, isFull: false }
      return draw(host, mine)
    }
    isOld = false
    if (spot !== null) {
      await saveShared(host.store, spot, seen, at)
      if (!hasPruned) {
        hasPruned = true
        await prune(host.store, at)
      }
    }
    await draw(host, mine)
  }

  /** A reading that failed as a whole: nothing older is drawn in its place, and it is tried again at a growing distance. */
  async function refuse(host: Host, mine: number, at: number, why: string): Promise<void> {
    const count = refusal?.count ?? 0
    refusal = { at, why, count: count + 1, nextAt: at + Math.min(slowMs, quickMs * 2 ** Math.min(count, 10)) }
    refusedAt = at
    seen = null
    isOld = false
    wanted = null
    await draw(host, mine)
  }

  async function look(host: Host, why: Why): Promise<void> {
    const now = await host.now()
    if (why === 'ask' && now - Math.max(askedAt, seen?.askedAt ?? askedAt) >= PRESS_GAP_MS) wanted = { since: now - PRESS_GAP_MS, gapMs: 0, isFull: true }
    else if (underWay > 0) return
    if (ghAt !== null && (why === 'turn' || now - ghAt >= GH_ENDED_MS)) {
      ghAt = null
      wanted ??= { since: now, gapMs: quickMs, isFull: false }
    }
    looks += 1
    underWay += 1
    const mine = looks
    isWaiting = false
    try {
      await step(host, mine, now)
    } catch (error) {
      if (mine === looks) await refuse(host, mine, now, error instanceof Error ? error.message : String(error))
    } finally {
      underWay -= 1
      if (underWay === 0 && claim !== null) {
        const { spot, version } = claim
        claim = null
        await dropClaim(host.store, spot, version)
      }
      if (mine === looks) await busy(host, isWaiting)
    }
  }

  async function readMerge(host: Host, target: Target): Promise<Reading> {
    const now = await host.now()
    let at = target.repo?.host.toLowerCase() ?? null
    if (at === null) {
      const found = await readFolder(host.run)
      at = found.kind === 'folder' ? (found.folder.place?.host ?? '') : ''
    }
    const limited = ({ why, since, until }: Pause): Reading => ({ kind: 'limited', why, since, until, number: null })
    const stands = await pauseOf(host, at, now)
    if (stands !== null && now < stands.until) return limited(stands)
    try {
      const reading = await readTarget(host.run, target)
      // None stood when this began, so one that ends after that moment began meanwhile: another reading was refused.
      const own = await refusals.get(at)
      if (own !== undefined && now < own.until) return limited(own)
      const others = await pauseOf(host, at, await host.now())
      return others !== null && now < others.until ? limited(others) : reading
    } catch (error) {
      if (!(error instanceof Limit)) throw error
      const next = await stop(host, error, at)
      if (at === (folder?.place?.host ?? '')) {
        wait(next)
        await draw(host, looks)
      }
      return limited(next)
    }
  }

  return { look, heardGh: now => void (ghAt = now), readMerge }
}
