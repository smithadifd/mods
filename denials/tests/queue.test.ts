// The queue the counting runs on: a job that never settles holds nothing back for longer than its limit.
import { describe, expect, test } from 'claude-code/testing'

import { JOB_MS, WAITING, drained, later } from '../hooks/queue'

/** A clock the test moves: `pass` lets every wait of that length or shorter run out. */
function hand() {
  const timers = new Set<{ ms: number; fn: () => void }>()
  const after = (ms: number, fn: () => void) => {
    const timer = { ms, fn }
    timers.add(timer)
    return { cancel: () => void timers.delete(timer) }
  }
  const pass = async (ms: number) => {
    for (const timer of [...timers]) {
      if (timer.ms > ms) continue
      timers.delete(timer)
      timer.fn()
    }
    await turnOver()
  }
  return { $: { clock: { after } } as unknown as Parameters<typeof later>[0], pass, timers }
}

/** Lets everything already resolved run. */
async function turnOver(): Promise<void> {
  for (let at = 0; at < 2_000; at += 1) await Promise.resolve()
}

const stuck = () => new Promise<void>(() => undefined)

describe('the queue', () => {
  test('runs jobs one at a time in the order they came, and a failed one stops nothing', async () => {
    const { $, timers } = hand()
    const ran: string[] = []
    later($, async () => {
      await Promise.resolve()
      ran.push('one')
    })
    later($, () => Promise.reject(new Error('a job failed')))
    later($, () => { throw new Error('a job failed at once') })
    later($, async () => void ran.push('two'))
    await drained($, 1)
    expect(ran).toEqual(['one', 'two'])
    expect(timers.size).toBe(0)
  })

  test('goes on when a job reaches its limit, and tells that job it is late', async () => {
    const { $, pass } = hand()
    const ran: string[] = []
    let isLate = () => false
    later($, late => {
      isLate = late
      return stuck()
    })
    later($, async () => void ran.push('next'))
    await pass(JOB_MS - 1)
    expect(ran).toEqual([])
    expect(isLate()).toBe(false)
    await pass(JOB_MS)
    expect(ran).toEqual(['next'])
    expect(isLate()).toBe(true)
  })

  test('takes no more jobs than its limit while one hangs, and takes them again after', async () => {
    const { $, pass } = hand()
    let ran = 0
    later($, stuck)
    for (let at = 0; at < WAITING + 50; at += 1) later($, async () => void (ran += 1))
    await turnOver()
    await pass(JOB_MS)
    expect(ran).toBe(WAITING - 1)
    later($, async () => void (ran += 1))
    await drained($, 1)
    expect(ran).toBe(WAITING)
  })

  test('is waited for no longer than asked, and with it a job that another one queued', async () => {
    const { $, pass } = hand()
    const ran: string[] = []
    later($, async () => later($, async () => {
      await turnOver()
      ran.push('queued by a job')
    }))
    await drained($, 100)
    expect(ran).toEqual(['queued by a job'])

    later($, stuck)
    let isOver = false
    const wait = drained($, 100).then(() => { isOver = true })
    await turnOver()
    expect(isOver).toBe(false)
    await pass(100)
    await wait
    expect(isOver).toBe(true)
    await pass(JOB_MS)
  })
})
