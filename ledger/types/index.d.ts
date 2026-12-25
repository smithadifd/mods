export type Status = 'open' | 'claimed' | 'blocked' | 'closed'
export type Standing = 'lean' | 'settled' | 'superseded'
export type Screen = 'home' | 'needs' | 'items' | 'seats' | 'item' | 'decisions' | 'search'

/** One row of `ledger query` or `ledger ready`. */
export type Item = {
  id: string
  type: string
  title: string
  status: Status | string
  owner: string | null
  claim: string | null
  createdAt: string
  updatedAt: string
  /** The id of the item's current anchor (`child-of`); absent from an older ledger's rows, null with no anchor. */
  parentId?: string | null
  /** How many of the item's children are not closed; absent from an older ledger's rows. */
  childrenOpen?: number | null
}

/** What `ledger doctor` says about the database. */
export type Doctor = {
  path: string
  schemaVersion: number
  /** `severity` and `reasons` are present only when the ledger's `doctor --json` carries them. */
  search: { status: string; behind: number; severity?: 'ok' | 'info' | 'warn'; reasons?: string[] }
  expiredClaims: { itemId: string; holder: string; expiresAt: string }[]
  /** Why doctor itself could not list the expired claims; present only then, so an empty list is never read as "none". */
  expiredUnread?: string
  /**
   * Lease-less claims older than 7 days. Present only when doctor's JSON carries `stale_claims`; a ledger that does
   * not emit the key leaves this out, and the pane draws nothing for it.
   */
  staleClaims?: { itemId: string; holder: string; claimedAt: string; ageSeconds: number | null }[]
}

/** One decision record from `ledger decisions`. */
export type Decision = {
  eventId: number
  itemId: string
  effect: string
  who: string
  whoKind: string
  standing: Standing | string
  verbatim: string
  recordedAt: string
  tags: { type: string; id: string }[]
  supersededBy: number | null
  result: string | null
  evidence: string | null
  phase: string | null
}

/** One row of `ledger questions`: an ask nobody has answered yet. */
export type OpenAsk = {
  /** The id of the event that asked. One item can have several open asks, so this and not the item names the row. */
  eventId: number
  itemId: string
  title: string
  question: string
  askedAt: string
}

/** The open asks across items, as Needs you lists them. */
export type Asks = {
  /** Oldest first. */
  rows: OpenAsk[]
  /** True when the ledger has more than it listed: the newest asks are the ones missing. */
  isCut: boolean
  /** False once the ledger has said that it knows no `questions`: an older one. */
  hasVerb: boolean
  /** Who asked, by event id; empty when the event names nobody. An id without a name yet has no key. */
  names: Record<string, string>
}

/** One open ask as the band and the shared store know it: the event's id and when it was recorded, in milliseconds. */
export type AskMark = { id: number; at: number | null }

/** What one read of the open asks found, and when it began. */
export type AskReading = { readAt: number; asks: AskMark[]; isCut: boolean }

/** A session's turn to read, under a name made up for it, until a moment on the engine's clock. */
export type AskClaim = { by: string; until: number }

/** What this session holds for the band. */
export type BandAsks = {
  /** What decided which ledger was read, and the store key of that ledger, null when it could not be told. */
  ctx: string
  key: string | null
  /** When the session began on this ledger, and when it last looked; the latter redraws the ages. */
  startedAt: number
  beat: number
  /** The last good reading; null before the first. */
  reading: AskReading | null
  /** The highest ask id seen, what a new ask is told by; null until a reading made since the session began. */
  seen: number | null
  isHidden: boolean
}

/** One option of an ask. */
export type AskOption = { label: string; description: string }

export type Question = {
  askedEventId: number | null
  options: AskOption[]
  question: string
  ask: string
  fallback: string
  recommendation: string
  unblocks: string
  effort: string
  added: string
}

/** A line of a card section, with the event it came from when the card says. */
export type Line = { eventId: number | null; text: string; href: string | null }

/** One event of the item's log, from `ledger export-item`. */
export type Event = {
  id: number
  kind: string
  actor: string | null
  harness: string | null
  model: string | null
  session: string | null
  /** True when the envelope names a session that is not a non-empty string (a number, an empty string); `session` is then null. */
  badSession?: boolean
  idempotencyKey: string
  hash: string
  recordedAt: string
  summary: string
  /** The event's payload as the ledger wrote it; the item screen's sections are projected from it. */
  payload: Record<string, unknown>
}

/** Where the item was minted from, when, and how long a claim runs. */
export type ItemHeader = { source: string | null; createdAt: string | null; leaseEnds: string | null }

/** One `item.linked` event (or the PR a loop build produced). `copyText` is set for a `url` link. */
export type LinkRow = { eventId: number; rel: string; target: string; href: string | null; copyText: string | null }

/** One `decision.elected` event. */
export type Election = {
  eventId: number
  recordedAt: string
  question: string
  chosen: string
  chosenDescription: string
  rejected: string[]
  scope: string
  quoteRef: number | null
  quotes: string[]
  askedEventId: number | null
  questionId: string
}

/** One `decision.recorded` event with its latest standing and result. */
export type DecisionRecord = {
  eventId: number
  recordedAt: string
  who: string
  whoKind: string
  relayedBy: string
  standing: string
  supersededBy: number | null
  effect: string
  tags: string[]
  verbatim: string
  phase: string
  evidence: string
  result: string
  resultEvidence: string
}

/** The latest `item.stopped` stamp. */
export type Stop = { eventId: number; recordedAt: string; point: string; phase: string; skills: string[]; refs: string[] }

/** One `item.tried` event. */
export type Tried = { eventId: number; what: string; outcome: string; phase: string; evidence: string }

/** A recorded review, or a review step the work loop completed. */
export type Review = {
  eventId: number
  round: number | null
  verdict: string
  head: string
  pr: string
  reviewer: string
  evidence: string
  findings: string[]
}

/** One `item.note`; `href` is the first web address in it. */
export type Note = { eventId: number; text: string; href: string | null }

/** One `item.spec` version; `bodyRecorded` is false when the event carries no string body. */
export type Spec = {
  eventId: number
  recordedAt: string
  version: number | null
  title: string
  body: string
  bodyRecorded: boolean
  acceptance: string
  size: string
  mergeClass: string
  source: string
  sourceRev: string
}

/** An item's resume card plus its log. */
export type Detail = {
  id: string
  type: string
  title: string
  status: Status | string
  owner: string | null
  claim: string | null
  nextStep: string
  questions: Question[]
  blockers: Line[]
  progress: Line[]
  /** Items linked to this one as their duplicate; only the card derives these. */
  duplicatedBy: Line[]
  footer: string
  revision: { id: number; hash: string } | null
  sourceEventIds: number[]
  events: Event[]
  /** Why the item's events could not be read; `null` when they were. */
  eventsError: string | null
  eventsOnItem: number
  eventsDecayed: number
}

/** The order of the item screen's timeline. */
export type TimelineOrder = 'newest' | 'oldest'

/** One hit of `ledger search`. */
export type Hit = {
  id: string
  itemId: string | null
  docType: string
  title: string
  snippet: string
  date: string
  score: number
  status: string | null
}

export type Verify = { ok: boolean; events: number; message: string; at: string }

/** The five reads the lists are drawn from; each is answered, refused and kept on its own. */
export type ListVerb = 'doctor' | 'query' | 'ready' | 'decisions' | 'questions'

/** One of those reads the ledger refused, or answered in a shape the pane does not read, the last time they ran. */
export type Refusal = { verb: ListVerb; reason: string }

/** The whole pane's state: one value, so a hot reload keeps the place. */
export type View = {
  screen: Screen
  isOpen: boolean
  loading: boolean
  error: string | null
  loadedAt: string | null
  /** The reads the latest load could not make; what an earlier load read stays on screen under a notice naming them. */
  refused: Refusal[]
  /** When each read last answered; a read that never did has no key. */
  readAt: Partial<Record<ListVerb, string>>
  /** Which ledger everything below was read from (`sourceOf`); null before the first read. */
  source: string | null
  /** True when `doctor` and `items` were answered in one refresh, so doctor's ended leases are about these very claims. */
  isSameRefresh: boolean
  doctor: Doctor | null
  items: Item[]
  ready: string[]
  decisions: Decision[]
  asks: Asks
  typeFilter: string
  statusFilter: string
  standingFilter: string
  page: number
  itemId: string | null
  item: Detail | null
  itemLoading: boolean
  itemError: string | null
  /** When the detail on screen was last read well; a refused read keeps that detail, marked stale with this age. */
  itemReadAt: string | null
  /** The items the open item can step through: the list it was opened from. */
  siblings: string[]
  /** The items left behind by opening one from another; `b` walks back through them. */
  history: string[]
  timelineOrder: TimelineOrder
  timelineKind: string
  /** Timeline rows expanded, by event id, so a re-read keeps them open. */
  openEvents: number[]
  /** Earlier spec versions expanded in the Spec section, by event id; kept apart from the Timeline's rows. */
  openSpecs: number[]
  expanded: number | null
  query: string
  hits: Hit[]
  searched: string | null
  verify: Verify | null
  verifying: boolean
}

declare module 'claude-code' {
  interface PluginState {
    ledger: {
      view: Shaped<View>
      asks: Shaped<BandAsks | null>
      claim: { key: string; by: string } | null
    }
  }
}
