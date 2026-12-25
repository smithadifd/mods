// What a verdict says, read into rows and counts. Pure: no `$`, no clock.
import type { DenialsDecider, DenialsLog, DenialsRow, DenialsStored, DenialsTally } from '../types'

/** Rows listed; older ones stay in the counts. Together with the caps below it keeps a full pane under the engine's text limit. */
export const ROWS = 150
const LINE_CHARS = 160
const REASON_CHARS = 300
const DETAIL_CHARS = 120

/** The arguments of a call that say what it does, in the order they are looked for. */
const TELLING = ['command', 'file_path', 'notebook_path', 'path', 'url', 'query', 'pattern', 'skill', 'description', 'prompt'] as const

/** What one verdict adds to the record. */
export type Note =
  /** The call was denied or asked about. */
  | { kind: 'verdict'; row: DenialsRow }
  /** Auto mode's classifier is about to answer the ask. */
  | { kind: 'judging'; id: string }
  /** The classifier allowed the call, so nobody was asked. */
  | { kind: 'settled'; id: string }

/** Who raised the question; `engine` for a call the model made. */
export type Origin = { readonly plugin: string }

/** The parts of a call this mod reads. */
export type Call = { tool: string; input: unknown; tool_use_id?: string; agentId?: string; approver?: string }

/** The parts of a verdict this mod reads. Each is checked before it is used: a form it does not know is not counted. */
export type Verdict = { decision?: unknown; reason?: unknown; rule?: unknown; hook?: unknown; setting?: unknown; plugin?: unknown }

export const NOTHING: DenialsTally = { denied: 0, asked: 0, unattended: 0, byTool: [], deniedBy: [] }

export function emptyLog(sessionId: string | null, earlier: DenialsTally = NOTHING, canStore = true): DenialsLog {
  return { sessionId, rows: [], earlier, canStore }
}

function words(value: unknown, limit: number): string | null {
  if (typeof value !== 'string') return null
  // Format characters go: zero-width ones hide text, and bidirectional marks change the order a row reads in.
  // Control characters become a space, so nothing a call holds can steer a terminal.
  const plain = value.replace(/\p{Cf}+/gu, '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim()
  if (plain === '') return null
  return plain.length > limit ? `${plain.slice(0, limit - 1)}…` : plain
}

/** The first line of what a call asks for that shows anything; empty when it carries none. */
export function firstLine(input: unknown): string {
  if (typeof input !== 'object' || input === null) return ''
  const args = input as Record<string, unknown>
  const named = TELLING.map(key => args[key]).find(value => typeof value === 'string' && value.trim() !== '')
  const text = typeof named === 'string' ? named : Object.keys(args).length === 0 ? '' : JSON.stringify(args)
  const line = text.split(/[\r\n\u2028\u2029]+/).find(one => words(one, LINE_CHARS) !== null)
  return words(line, LINE_CHARS) ?? ''
}

/** The id of a call the model made; `null` for a question that is no such call, which is not counted. */
function modelCall(e: Call, origin: Origin): string | null {
  return origin.plugin === 'engine' && typeof e.tool_use_id === 'string' && e.tool_use_id !== '' ? e.tool_use_id : null
}

function rowOf(id: string, e: Call, decision: 'ask' | 'deny', verdict: Verdict, by: [DenialsDecider, unknown], at: number): Note {
  return {
    kind: 'verdict',
    row: {
      id,
      at,
      tool: words(e.tool, DETAIL_CHARS) ?? 'unknown tool',
      line: firstLine(e.input),
      decision,
      by: by[0],
      detail: words(by[1], DETAIL_CHARS),
      reason: words(verdict.reason, REASON_CHARS),
      isUnattended: decision === 'ask' && e.approver === undefined,
      isSubagent: e.agentId !== undefined,
      isHeld: false,
    },
  }
}

/** Who a `tool.check` verdict says decided. A mode or a tool's own check leaves no name, and is not guessed. */
function checkedBy(verdict: Verdict): [DenialsDecider, unknown] {
  if (typeof verdict.plugin === 'string') return ['mod', verdict.plugin]
  if (typeof verdict.rule === 'string') return ['rule', verdict.rule]
  if (typeof verdict.hook === 'string') return ['hook', verdict.hook]
  if (typeof verdict.setting === 'string') return ['setting', verdict.setting]
  return ['not reported', null]
}

/** What a `tool.check` verdict adds; `null` for an allow, an unknown form, or a question that is no call of the model's. */
export function checked(e: Call, verdict: Verdict, origin: Origin, at: number): Note | null {
  const id = modelCall(e, origin)
  if (id === null) return null
  if (verdict.decision !== 'ask' && verdict.decision !== 'deny') return null
  return rowOf(id, e, verdict.decision, verdict, checkedBy(verdict), at)
}

export function judging(e: Call, origin: Origin): Note | null {
  const id = modelCall(e, origin)
  return id === null ? null : { kind: 'judging', id }
}

/** What a `tool.judge` verdict adds. With no mod named it is the classifier's, whose `ask` means it gave no verdict. */
export function judged(e: Call, verdict: Verdict, origin: Origin, at: number): Note | null {
  const id = modelCall(e, origin)
  if (id === null) return null
  if (verdict.decision === 'allow') return { kind: 'settled', id }
  if (verdict.decision !== 'ask' && verdict.decision !== 'deny') return null
  const by: [DenialsDecider, unknown] =
    typeof verdict.plugin === 'string' ? ['mod', verdict.plugin] : verdict.decision === 'deny' ? ['classifier', null] : ['not reported', null]
  return rowOf(id, e, verdict.decision, verdict, by, at)
}

/** One call, two verdicts: a refusal is final, and an ask keeps the name and the reason it had unless the later one names a mod. */
function merge(held: DenialsRow, later: DenialsRow): DenialsRow {
  if (held.decision === 'deny') return held
  if (later.decision === 'deny' || later.by === 'mod') return later
  return { ...held, reason: held.reason ?? later.reason, isHeld: false }
}

/** The log with the note taken in; the same object when the note changes nothing. */
export function apply(log: DenialsLog, note: Note): DenialsLog {
  const id = note.kind === 'verdict' ? note.row.id : note.id
  const at = log.rows.findIndex(row => row.id === id)
  const known = log.rows[at]
  if (note.kind === 'verdict') {
    if (known === undefined) return trimmed({ ...log, rows: [...log.rows, note.row] })
    const merged = merge(known, note.row)
    return merged === known ? log : { ...log, rows: log.rows.with(at, merged) }
  }
  // A mod's ask is a person's to answer, whatever the classifier says.
  if (known === undefined || known.decision === 'deny' || known.by === 'mod') return log
  if (note.kind === 'settled') return { ...log, rows: log.rows.toSpliced(at, 1) }
  return known.isHeld ? log : { ...log, rows: log.rows.with(at, { ...known, isHeld: true }) }
}

function trimmed(log: DenialsLog): DenialsLog {
  const extra = log.rows.length - ROWS
  if (extra <= 0) return log
  return { ...log, rows: log.rows.slice(extra), earlier: counted(log.earlier, log.rows.slice(0, extra)) }
}

function counted(from: DenialsTally, rows: readonly DenialsRow[]): DenialsTally {
  const tools = new Map(from.byTool.map(one => [one.tool, { ...one }]))
  const deciders = new Map(from.deniedBy.map(one => [one.by, one.count]))
  let { denied, asked, unattended } = from
  for (const row of rows) {
    if (row.isHeld) continue
    const tool = tools.get(row.tool) ?? { tool: row.tool, denied: 0, asked: 0 }
    tools.set(row.tool, tool)
    if (row.decision === 'deny') {
      denied += 1
      tool.denied += 1
      deciders.set(row.by, (deciders.get(row.by) ?? 0) + 1)
    } else {
      asked += 1
      tool.asked += 1
      if (row.isUnattended) unattended += 1
    }
  }
  return {
    denied,
    asked,
    unattended,
    byTool: [...tools.values()].sort((a, b) => b.denied - a.denied || b.asked - a.asked || (a.tool < b.tool ? -1 : 1)),
    deniedBy: [...deciders].map(([by, count]) => ({ by, count })),
  }
}

/** Every call the session counted, by tool and by who denied it. */
export function tally(log: DenialsLog): DenialsTally {
  return counted(log.earlier, log.rows)
}

/** The rows to list, newest first. */
export function listed(log: DenialsLog): DenialsRow[] {
  return log.rows.filter(row => !row.isHeld).reverse()
}

/** The status segment; `null` at zero, where nothing is drawn. */
export function segment(counts: DenialsTally): string | null {
  const parts = [counts.denied > 0 ? `${counts.denied} denied` : '', counts.asked > 0 ? `${counts.asked} asked` : ''].filter(part => part !== '')
  return parts.length === 0 ? null : parts.join(', ')
}

const DECIDERS: readonly string[] = ['rule', 'hook', 'classifier', 'mod', 'setting', 'not reported'] satisfies DenialsDecider[]

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/** A stored tally read back; `null` for anything this version did not write. */
export function parseTally(value: unknown): DenialsTally | null {
  const { denied, asked, unattended, byTool, deniedBy } = record(value)
  if (!count(denied) || !count(asked) || !count(unattended) || !Array.isArray(byTool) || !Array.isArray(deniedBy)) return null
  const tools: DenialsTally['byTool'] = []
  for (const one of byTool.map(record)) {
    if (typeof one.tool !== 'string' || !count(one.denied) || !count(one.asked)) return null
    tools.push({ tool: one.tool, denied: one.denied, asked: one.asked })
  }
  const deciders: DenialsTally['deniedBy'] = []
  for (const one of deniedBy.map(record)) {
    if (typeof one.by !== 'string' || !DECIDERS.includes(one.by) || !count(one.count)) return null
    deciders.push({ by: one.by as DenialsDecider, count: one.count })
  }
  return { denied, asked, unattended, byTool: tools, deniedBy: deciders }
}

/** What the shared store holds for a session. `at` is `null` in the form that carried no time; the counts still stand. */
export function parseStored(value: unknown): { counts: DenialsTally; at: number | null } | null {
  const counts = parseTally(value)
  const { at } = record(value)
  if (counts === null || (at !== undefined && !count(at))) return null
  return { counts, at: at ?? null }
}
