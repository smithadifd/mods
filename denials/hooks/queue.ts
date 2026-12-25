// The mod's own work, kept off the path of a verdict: one job at a time, each with a limit.
import type { EngineInterface } from 'claude-code'

type Clock = Pick<EngineInterface, 'clock'>

/** Work to do in its turn. Past its limit `isLate` is true, and it must write nothing more: newer jobs have run since. */
export type Job = (isLate: () => boolean) => Promise<void>

/** How long one job may hold back the ones behind it. */
export const JOB_MS = 5_000
/** Jobs that may wait, the running one included. A job past it is dropped: something the mod leans on has stopped answering. */
export const WAITING = 200

let queue: Promise<void> = Promise.resolve()
let waiting = 0

/** True once `work` has settled, false when `ms` pass first. A rejection of `work` is passed on. */
export async function settles($: Clock, ms: number, work: Promise<unknown>): Promise<boolean> {
  let timer: { cancel: () => void } | undefined
  try {
    return await Promise.race([
      work.then(() => true),
      new Promise<boolean>(done => {
        timer = $.clock.after(ms, () => done(false))
      }),
    ])
  } finally {
    timer?.cancel()
  }
}

async function run($: Clock, job: Job): Promise<void> {
  let isOver = false
  try {
    await settles($, JOB_MS, job(() => isOver))
  } catch {
    // A job that fails is dropped.
  } finally {
    isOver = true
    waiting -= 1
  }
}

/** Runs the job after the ones before it. Nothing that decides about a call waits for it. */
export function later($: Clock, job: Job): void {
  if (waiting >= WAITING) return
  waiting += 1
  queue = queue.then(() => run($, job))
}

/** Resolves when no job is waiting, or after `ms`. */
export async function drained($: Clock, ms: number): Promise<void> {
  const idle = async (): Promise<void> => {
    // A job may have queued another.
    while (waiting > 0) await queue
  }
  await settles($, ms, idle())
}
