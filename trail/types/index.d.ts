/** What a call did with a path. */
export type TrailKind = 'read' | 'searched' | 'edited'

/** One path the session touched: all that is kept of the calls that named it. */
export type TrailTouch = {
  /** Absolute, `/`-separated. */
  path: string
  kinds: TrailKind[]
  /** The area it sits in: the root of its repository, else a folder, else empty for a path outside both. */
  area: string
  /** The area's own name, never a path. */
  areaName: string
  /** The path under its area. */
  label: string
  /** True when only sub-agents touched it, so none of it is in the main conversation. */
  isAgentOnly: boolean
}

export type TrailCount = { name: string; count: number }

/** The trail as the session's state holds it. Names, paths and counts; never a call's text or result. */
export type Trail = {
  /** The session the trail belongs to; another id starts a new trail. */
  session: string | null
  /** Touched since the last compaction, the latest last. */
  files: TrailTouch[]
  /** Touched only before the last compaction. */
  earlier: TrailTouch[]
  compactions: number
  /** Shell commands run, sub-agents' included. */
  shell: number
  /** Shell commands of the main conversation alone. */
  mainShell: number
  /** Every tool that is neither a file tool nor a shell, by name. */
  others: TrailCount[]
  /** File calls that named no full path, or one with hidden characters, so nothing could be listed for them. */
  unnamed: number
  /** Rows or calls of a shape the mod does not know. */
  unreadable: number
  agents: number
  /** Sub-agents whose calls the engine did not give. */
  agentsUnread: number
  /** Folders the engine could not name a repository for, because the question failed. */
  unplaced: number
  /** True when the engine gave only the newest messages, of the session or of a sub-agent. */
  isPartial: boolean
  /** True when files touched before a compaction may be missing from `earlier`. */
  isEarlierPartial: boolean
  isFailed: boolean
  readAt: number | null
}

export type TrailCategory = { id: string; name: string; tokens: number }
export type TrailMemory = { path: string; type: string; tokens: number }
export type TrailListed = { name: string; source: string; tokens: number }
export type TrailServer = { name: string; tokens: number; loaded: number; onDemand: number }
export type TrailToolShare = { name: string; tokens: number; calls: number; results: number }

/** The engine's context breakdown, cut to what the pane draws. */
export type TrailLoaded = {
  total: number
  window: number
  percent: number
  /** The size at which the engine compacts by itself; null when it does not. */
  compactsAt: number | null
  used: TrailCategory[]
  onDemand: number
  memory: TrailMemory[]
  skills: { total: number; included: number; tokens: number; list: TrailListed[] } | null
  servers: TrailServer[]
  agents: TrailListed[]
  messages: { total: number; tools: TrailToolShare[]; rest: TrailCategory[] } | null
}

export type TrailPane = {
  isOpen: boolean
  isReading: boolean
  loaded: TrailLoaded | null
  isLoadedFailed: boolean
  /** The lists shown whole, by key. */
  open: string[]
}

declare module 'claude-code' {
  interface PluginState {
    trail: {
      trail: Shaped<Trail>
      pane: Shaped<TrailPane>
    }
  }
}
