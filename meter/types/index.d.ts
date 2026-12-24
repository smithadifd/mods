/** Where the context stands against the handoff line and the limit. */
export type Zone = 'unknown' | 'ok' | 'near' | 'handoff' | 'limit'

export type PlanWindow = {
  /** `five_hour`, `seven_day`, `spend_limit`, or a kind this mod does not know. */
  kind: string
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
}

declare module 'claude-code' {
  interface PluginState {
    meter: {
      reading: Reading | null
      hiddenZone: Zone | null
      toastedZone: Zone | null
    }
  }
}
