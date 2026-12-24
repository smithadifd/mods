// What a verdict is read as: who decided, what is counted, and what is not.
import { describe, expect, test } from 'claude-code/testing'

import type { DenialsLog } from '../types'
import { ROWS, apply, checked, emptyLog, firstLine, judged, judging, listed, parseStored, parseTally, segment, tally } from '../hooks/model'
import type { Call, Note, Verdict } from '../hooks/model'

const ENGINE = { plugin: 'engine' }

function call(id: string, more: Partial<Call> = {}): Call {
  return { tool: 'Bash', input: { command: 'make report' }, tool_use_id: id, approver: 'person', ...more }
}

function after(...notes: (Note | null)[]): DenialsLog {
  return notes.reduce<DenialsLog>((log, note) => (note === null ? log : apply(log, note)), emptyLog('session-one'))
}

const deny = (id: string, verdict: Verdict = {}, more: Partial<Call> = {}) => checked(call(id, more), { decision: 'deny', ...verdict }, ENGINE, 1)
const ask = (id: string, verdict: Verdict = {}, more: Partial<Call> = {}) => checked(call(id, more), { decision: 'ask', ...verdict }, ENGINE, 1)
const judge = (id: string, verdict: Verdict) => judged(call(id), verdict, ENGINE, 2)

describe('who decided', () => {
  const cases: [string, Note | null, string, string | null][] = [
    ['a rule', deny('a', { rule: 'Bash(rm:*)', hook: 'PreToolUse' }), 'rule', 'Bash(rm:*)'],
    ['a hook', deny('a', { hook: 'PreToolUse' }), 'hook', 'PreToolUse'],
    ['an option', ask('a', { setting: 'permissions.example' }), 'setting', 'permissions.example'],
    ['a mod at the check', ask('a', { plugin: 'careful', rule: 'Bash(rm:*)' }), 'mod', 'careful'],
    ['a verdict that names nobody', deny('a', { reason: 'plan mode' }), 'not reported', null],
    ['the classifier', judge('a', { decision: 'deny', reason: 'outside the task' }), 'classifier', null],
    ['a mod at the classifier', judge('a', { decision: 'deny', plugin: 'careful' }), 'mod', 'careful'],
  ]
  for (const [name, note, by, detail] of cases) {
    test(name, () => {
      const row = after(note).rows[0]
      expect(row?.by).toBe(by)
      expect(row?.detail).toBe(detail)
    })
  }

  test('a verdict with no reason, and one whose reason is no text, have none', () => {
    expect(after(deny('a')).rows[0]?.reason).toBe(null)
    expect(after(deny('a', { reason: 7 })).rows[0]?.reason).toBe(null)
    expect(after(deny('a', { reason: 'the rule' })).rows[0]?.reason).toBe('the rule')
  })
})

describe('what is counted', () => {
  test('a denial and an ask are, an allow and an unknown form are not', () => {
    expect(deny('a')).not.toBe(null)
    expect(ask('a')).not.toBe(null)
    for (const decision of ['allow', 'Deny', 'deny ', 'block', '', undefined, null, 1, { deny: true }]) {
      expect(checked(call('a'), { decision }, ENGINE, 1)).toBe(null)
      if (decision !== 'allow') expect(judged(call('a'), { decision }, ENGINE, 1)).toBe(null)
    }
  })

  test('only the model\'s own calls are: not a question without an id, not another mod\'s', () => {
    expect(checked({ tool: 'Bash', input: {} }, { decision: 'deny' }, ENGINE, 1)).toBe(null)
    expect(checked(call('a'), { decision: 'deny' }, { plugin: 'careful' }, 1)).toBe(null)
    expect(judged(call('a'), { decision: 'deny' }, { plugin: 'careful' }, 1)).toBe(null)
    expect(judging(call('a'), { plugin: 'careful' })).toBe(null)
  })

  test('by tool and by who denied it', () => {
    const counts = tally(after(deny('a', { rule: 'x' }), deny('b', { rule: 'y' }), ask('c', {}, { tool: 'Edit' }), judge('d', { decision: 'deny' })))
    expect(counts).toEqual({
      denied: 3,
      asked: 1,
      unattended: 0,
      byTool: [
        { tool: 'Bash', denied: 3, asked: 0 },
        { tool: 'Edit', denied: 0, asked: 1 },
      ],
      deniedBy: [
        { by: 'rule', count: 2 },
        { by: 'classifier', count: 1 },
      ],
    })
  })

  test('an ask with nobody named to answer it is told apart', () => {
    const counts = tally(after(ask('a'), ask('b', {}, { approver: undefined }), deny('c', {}, { approver: undefined })))
    expect(counts.asked).toBe(2)
    expect(counts.unattended).toBe(1)
  })
})

describe('one call, more than one verdict', () => {
  test('an ask the classifier allows was put to nobody, and is not counted', () => {
    const waiting = after(ask('a'), judging(call('a'), ENGINE))
    expect(segment(tally(waiting))).toBe(null)
    expect(listed(waiting)).toHaveLength(0)
    expect(apply(waiting, judge('a', { decision: 'allow' }) as Note).rows).toHaveLength(0)
  })

  test('an ask the classifier refuses is one denial', () => {
    const log = after(ask('a', { reason: 'needs a look' }), judging(call('a'), ENGINE), judge('a', { decision: 'deny', reason: 'outside the task' }))
    expect(segment(tally(log))).toBe('1 denied')
    expect(log.rows[0]).toMatchObject({ by: 'classifier', reason: 'outside the task', isHeld: false })
  })

  test('an ask the classifier gives no verdict on stays an ask, with the name and reason it had', () => {
    const log = after(ask('a', { rule: 'Bash(make:*)', reason: 'the rule asks' }), judging(call('a'), ENGINE), judge('a', { decision: 'ask', reason: 'no answer' }))
    expect(segment(tally(log))).toBe('1 asked')
    expect(log.rows[0]).toMatchObject({ by: 'rule', reason: 'the rule asks', isHeld: false })
  })

  test('a mod\'s ask is a person\'s to answer: the classifier neither hides nor settles it', () => {
    const waiting = after(ask('a', { plugin: 'careful' }), judging(call('a'), ENGINE))
    expect(segment(tally(waiting))).toBe('1 asked')
    expect(segment(tally(apply(waiting, judge('a', { decision: 'allow' }) as Note)))).toBe('1 asked')
  })

  test('a refusal is final: nothing after it changes the row', () => {
    const refused = after(deny('a', { rule: 'x' }))
    for (const note of [ask('a'), judging(call('a'), ENGINE), judge('a', { decision: 'allow' }), judge('a', { decision: 'deny' })]) {
      expect(apply(refused, note as Note)).toBe(refused)
    }
  })
})

describe('the rows', () => {
  test('past the limit the oldest leave the list and stay in the counts', () => {
    const log = after(...Array.from({ length: ROWS + 3 }, (_, at) => deny(`call-${at}`, { rule: 'x' })))
    expect(log.rows).toHaveLength(ROWS)
    expect(log.rows[0]?.id).toBe('call-3')
    expect(tally(log).denied).toBe(ROWS + 3)
    expect(tally(log).deniedBy).toEqual([{ by: 'rule', count: ROWS + 3 }])
  })

  test('the newest is first', () => {
    expect(listed(after(deny('a'), deny('b'))).map(row => row.id)).toEqual(['b', 'a'])
  })

  test('the first line says what the call asks for', () => {
    expect(firstLine({ command: '\n  make report\nmake clean', description: 'Build' })).toBe('make report')
    expect(firstLine({ file_path: 'notes/plan.md', content: 'long' })).toBe('notes/plan.md')
    expect(firstLine({ count: 3 })).toBe('{"count":3}')
    expect(firstLine({})).toBe('')
    expect(firstLine('text')).toBe('')
    expect(firstLine(null)).toBe('')
    expect(firstLine({ command: 'printf \u001b[31mred' })).toBe('printf  [31mred')
    expect(firstLine({ command: 'x'.repeat(500) })).toHaveLength(160)
  })
})

describe('what a row reads as', () => {
  test('marks that show nothing or turn the reading order are dropped from every part of it', () => {
    const marks = '\u200b\u200c\u200d\u200e\u200f\u061c\u202a\u202b\u202c\u202d\u202e\u2060\u2066\u2067\u2068\u2069\ufeff\u00ad'
    for (const mark of marks) expect(firstLine({ command: `make ${mark}report` })).toBe('make report')
    const row = after(deny('a', { rule: `Bash(${marks}rm:*)`, reason: `no${marks} removals` }, { tool: `Ba${marks}sh` })).rows[0]
    expect(row).toMatchObject({ tool: 'Bash', detail: 'Bash(rm:*)', reason: 'no removals' })
  })

  test('a first line that shows nothing gives way to the next', () => {
    expect(firstLine({ command: '\u200b\u202e\nrm notes.txt' })).toBe('rm notes.txt')
    expect(firstLine({ command: '\u200b' })).toBe('')
  })
})

describe('the segment', () => {
  test('is nothing at zero, and names what there is', () => {
    expect(segment(tally(emptyLog('session-one')))).toBe(null)
    expect(segment(tally(after(deny('a'))))).toBe('1 denied')
    expect(segment(tally(after(ask('a'))))).toBe('1 asked')
    expect(segment(tally(after(deny('a'), deny('b'), ask('c'))))).toBe('2 denied, 1 asked')
  })
})

describe('a stored tally read back', () => {
  test('is the one that was stored', () => {
    const counts = tally(after(deny('a', { rule: 'x' }), ask('b')))
    expect(parseTally(JSON.parse(JSON.stringify(counts)))).toEqual(counts)
  })

  test('carries its time, and is still read in the form that had none', () => {
    const counts = tally(after(deny('a', { rule: 'x' })))
    expect(parseStored({ ...counts, at: 7 })).toEqual({ counts, at: 7 })
    expect(parseStored(counts)).toEqual({ counts, at: null })
    for (const at of [null, '7', -1, 0.5]) expect(parseStored({ ...counts, at })).toBe(null)
    expect(parseStored({ at: 7 })).toBe(null)
  })

  test('is refused in any other form', () => {
    const good = { denied: 1, asked: 0, unattended: 0, byTool: [{ tool: 'Bash', denied: 1, asked: 0 }], deniedBy: [{ by: 'rule', count: 1 }] }
    expect(parseTally(good)).toEqual(good)
    const bad: unknown[] = [
      null,
      3,
      [],
      {},
      { ...good, denied: -1 },
      { ...good, asked: '0' },
      { ...good, unattended: 0.5 },
      { ...good, byTool: undefined },
      { ...good, byTool: [{ tool: 1, denied: 1, asked: 0 }] },
      { ...good, byTool: [null] },
      { ...good, deniedBy: [{ by: 'someone', count: 1 }] },
      { ...good, deniedBy: [{ by: 'rule' }] },
    ]
    for (const value of bad) expect(parseTally(value)).toBe(null)
  })
})
