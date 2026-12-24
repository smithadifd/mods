// The one promise of this mod: what the engine decided about a call is what the engine gets back.
import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { watched } from '../hooks/watch'

type On = Parameters<TestBody>[1]
type Verdict = { decision: 'allow' | 'ask' | 'deny'; reason?: string; rule?: string; hook?: string; setting?: string }

const VERDICTS: readonly Verdict[] = [
  { decision: 'allow' },
  { decision: 'allow', reason: 'the rule allows it', rule: 'Bash(ls:*)' },
  { decision: 'ask' },
  { decision: 'ask', reason: 'the rule asks', rule: 'Bash(git commit:*)' },
  { decision: 'ask', reason: 'a hook asked', hook: 'PreToolUse' },
  { decision: 'ask', reason: 'outside the folder', setting: 'permissions.blockReadsOutsideWorkingDirectories' },
  { decision: 'deny' },
  { decision: 'deny', reason: 'the rule denies it', rule: 'Bash(rm:*)' },
]

const CALL = { tool: 'Bash', input: { command: 'ls -la' }, tool_use_id: 'call-1' }

/** The nouns the mod calls, answered as a working session answers them. */
function session(on: On): void {
  mock.store(on)
  mock.clock(on)
  on('session.id', () => ({ value: 'session-one' }))
}

describe('the verdict the engine gets back', () => {
  for (const verdict of VERDICTS) {
    const name = `${verdict.decision}${verdict.reason === undefined ? '' : `, ${verdict.reason}`}`

    test(`tool.check: ${name}`, async ($, on) => {
      session(on)
      on('tool.check', () => ({ ...verdict }))
      expect(await $.tool.check(CALL)).toEqual(verdict)
    })

    test(`tool.judge: ${name}`, async ($, on) => {
      session(on)
      const judged = { decision: verdict.decision, ...(verdict.reason === undefined ? {} : { reason: verdict.reason }) }
      on('tool.judge', () => ({ ...judged }))
      expect(await $.tool.judge(CALL)).toEqual(judged)
    })
  }

  test('an allowed call runs, a denied call does not', async ($, on) => {
    session(on)
    const ran: string[] = []
    on('tool.check', (_, e) => (JSON.stringify(e.input).includes('rm') ? { decision: 'deny', reason: 'no removals' } : { decision: 'allow' }))
    on('tool.call', { tool: 'Bash' }, (_, e) => {
      ran.push(e.command)
      return { result: { stdout: '', stderr: '', interrupted: false } }
    })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    const refused = await $.tool.call({ tool: 'Bash', command: 'rm notes.txt' })
    expect(ran).toEqual(['ls'])
    expect(JSON.stringify(refused)).toContain('no removals')
  })
})

describe('the verdict when everything the mod leans on fails', () => {
  for (const verdict of VERDICTS) {
    const name = `${verdict.decision}${verdict.reason === undefined ? '' : `, ${verdict.reason}`}`

    test(`${name}: the session, the state and the store all reject`, async ($, on) => {
      const fail = (): never => {
        throw new Error('nothing works here')
      }
      on('session.id', fail)
      on('state.get', fail)
      on('state.set', fail)
      on('store.get', fail)
      on('store.set', fail)
      on('store.keys', fail)
      on('tool.check', () => ({ ...verdict }))
      on('tool.judge', () => ({ decision: verdict.decision }))
      expect(await $.tool.check(CALL)).toEqual(verdict)
      expect(await $.tool.judge(CALL)).toEqual({ decision: verdict.decision })
    })
  }

  test('a state that never answers does not hold the verdict', async ($, on) => {
    on('session.id', () => new Promise<never>(() => undefined))
    on('tool.check', () => ({ decision: 'deny', reason: 'no' }))
    expect(await $.tool.check(CALL)).toEqual({ decision: 'deny', reason: 'no' })
  })
})

const nothing = (): void => undefined

const boom = (): never => {
  throw new Error('a bug in the counter')
}

describe('a hook whose own code throws', () => {
  const cases = [
    { name: 'before the engine\'s step', before: boom, after: nothing },
    { name: 'after the engine\'s step', before: nothing, after: boom },
    { name: 'before and after the engine\'s step', before: boom, after: boom },
    { name: 'nowhere', before: nothing, after: nothing },
  ]

  for (const { name, before, after } of cases) {
    for (const decision of ['allow', 'ask', 'deny', 'a form no one has seen'] as const) {
      test(`${name}: ${decision} comes back as the same object, asked for once`, async () => {
        const verdict = Object.freeze({ decision, reason: 'as the engine said it' })
        let asked = 0
        const step = () => {
          asked += 1
          return Promise.resolve(verdict)
        }
        expect(await watched(step, before, after)).toBe(verdict)
        expect(asked).toBe(1)
      })
    }

    test(`${name}: a chain that rejects still rejects`, async () => {
      await expect(watched(() => Promise.reject(new Error('interrupted')), before, after)).rejects.toThrow('interrupted')
    })
  }

  test('before the engine\'s step: nothing is counted for that call, and the next one counts', async () => {
    const verdict = Object.freeze({ decision: 'deny' })
    const counted: unknown[] = []
    expect(await watched(() => Promise.resolve(verdict), boom, one => counted.push(one))).toBe(verdict)
    expect(counted).toEqual([])
    expect(await watched(() => Promise.resolve(verdict), nothing, one => counted.push(one))).toBe(verdict)
    expect(counted).toEqual([verdict])
  })
})
