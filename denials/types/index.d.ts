/** Who decided, where the verdict carries it. */
export type DenialsDecider = 'rule' | 'hook' | 'classifier' | 'mod' | 'setting' | 'not reported'

/** One call that was denied or asked about. A call is one row, however many verdicts it met. */
export type DenialsRow = {
  /** The call's own id. */
  id: string
  /** Milliseconds since the epoch, when the verdict was seen. */
  at: number
  tool: string
  /** The first line of what was asked for; empty when the call carries none. */
  line: string
  decision: 'ask' | 'deny'
  by: DenialsDecider
  /** The rule as written, the hook's event, the mod's name or the option's key; `null` when there is none. */
  detail: string | null
  /** `null` when the verdict carries no reason. */
  reason: string | null
  /** An ask for which the engine named nobody who could answer. */
  isUnattended: boolean
  isSubagent: boolean
  /** An ask auto mode's classifier is deciding: not counted unless it comes back as an ask. */
  isHeld: boolean
}

/** Counts only, never a word of a call. */
export type DenialsTally = {
  denied: number
  asked: number
  /** How many of `asked` named nobody who could answer. */
  unattended: number
  byTool: { tool: string; denied: number; asked: number }[]
  deniedBy: { by: DenialsDecider; count: number }[]
}

/** What the shared store holds for a session: its counts and when they were written, in milliseconds since the epoch. */
export type DenialsStored = DenialsTally & { at: number }

/** The session's record. */
export type DenialsLog = {
  /** The session it counts; `null` before the first count. */
  sessionId: string | null
  /** Oldest first. */
  rows: DenialsRow[]
  /** Counted, and no longer listed: rows past the limit, and what the session counted before a restart. */
  earlier: DenialsTally
  /** False when the stored tally could not be read, so that a smaller count never replaces it. */
  canStore: boolean
}

declare module 'claude-code' {
  interface PluginState {
    denials: {
      log: Shaped<DenialsLog>
    }
  }
}
