/** Where the context stands against the handoff line and the limit. */
export type Zone = 'unknown' | 'ok' | 'near' | 'handoff' | 'limit'

/** A line the context can pass. */
export type Line = 'handoff' | 'limit'

export type PlanWindow = {
  /** `five_hour`, `seven_day`, `spend_limit`, or a kind this mod does not know. */
  kind: string
  /** As the engine gives it, with up to one decimal; the drawing rounds it. */
  percentUsed: number
  resetsAt: string | null
}

export type Reading = {
  /** Null until the first response of a fresh or just compacted session. */
  tokens: number | null
  /** The model's context window, in tokens. */
  window: number
  planWindows: PlanWindow[]
  /** The engine's own estimate at list price, not a charge. */
  costUsd: number | null
  /** The cost includes a model whose price the engine does not know. */
  hasUnknownPrice: boolean
}

/** What a request asked for: the model's id, and the effort, null where none was sent. */
export type Setting = { model: string; effort: string | number | null }

export type Sent = {
  turnId: string
  /** What the turn's latest request asked for. */
  now: Setting
  /** What the turn before ended on; the same as the first request in a session's first turn. */
  before: Setting
}

declare module 'claude-code' {
  interface PluginState {
    meter: {
      reading: Reading | null
      sent: Sent | null
      /** The line the last known context size stood past. */
      lastLine: Line | null
      /** The line whose band the person hid. */
      hiddenLine: Line | null
    }
  }
}
