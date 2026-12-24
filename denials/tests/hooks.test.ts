// The two real hooks, called as the engine calls them, with a call that makes the counting itself throw.
//
// The engine drops a hook that throws and keeps its own verdict, so from the outside a guarded hook and an unguarded one
// look alike. Called directly, an unguarded one rejects.
import { describe, expect, test } from 'claude-code/testing'

import { register } from '../hooks/register'

type Hook = ($: unknown, e: unknown, next: unknown) => Promise<unknown>

/** The hooks the mod registers, by event. */
function registered(): Map<string, Hook> {
  const hooks = new Map<string, Hook>()
  const on = (event: string, ...rest: unknown[]) => {
    hooks.set(event, rest[rest.length - 1] as Hook)
    return { catch: () => undefined }
  }
  ;(register as unknown as (on: unknown) => void)(on)
  return hooks
}

/** An engine nothing may be asked of: it notes the nouns that were reached for. */
function untouched() {
  const reached: string[] = []
  const $ = new Proxy({}, {
    get: (_, noun) => {
      reached.push(String(noun))
      throw new Error('out of reach')
    },
  })
  return { $, reached }
}

function circular(): Record<string, unknown> {
  const input: Record<string, unknown> = { count: 1 }
  input.self = input
  return input
}

describe('a call that makes the counting throw', () => {
  const calls: [string, () => Record<string, unknown>][] = [
    ['an input that holds itself', () => ({ tool: 'Bash', input: circular(), tool_use_id: 'call-1' })],
    ['an input that throws when it is read', () => ({ tool: 'Bash', input: { get command() { throw new Error('unreadable') } }, tool_use_id: 'call-1' })],
    ['an id that throws when it is read', () => ({ tool: 'Bash', input: {}, get tool_use_id() { throw new Error('unreadable') } })],
  ]
  for (const event of ['tool.check', 'tool.judge']) {
    for (const [name, call] of calls) {
      for (const decision of ['ask', 'deny']) {
        test(`${event}, ${name}: ${decision} comes back as the same object`, async () => {
          const verdict = Object.freeze({ decision, reason: 'as the engine said it' })
          const next = Object.assign(() => Promise.resolve(verdict), { origin: { plugin: 'engine' } })
          const { $, reached } = untouched()
          const hook = registered().get(event)
          expect(hook).toBeDefined()
          expect(await hook?.($, call(), next)).toBe(verdict)
          // The classifier's hook may note that a verdict is on its way; the verdict itself is not counted.
          if (event === 'tool.check') expect(reached).toEqual([])
        })
      }
    }
  }
})
