/** A thing that was read, or the reason it was not. Nothing unread is ever drawn as good. */
export type Known<T> = { known: true; value: T } | { known: false; why: string }

/** A pull request by its address: the host and repository it lives in, and its number. */
export type PullRef = { host: string; owner: string; repo: string; number: number }

export type ReviewState = 'approved' | 'changes' | 'commented' | 'dismissed' | 'pending' | 'unknown'

/** One submitted review. `head` is the commit it was given on; null when GitHub no longer names one. */
export type Review = { by: string; state: ReviewState; at: string; head: string | null }

/** What `gh pr view --json` says of the pull request. `head` is the head GitHub holds. */
export type Pull = {
  ref: PullRef
  title: string
  url: string
  state: 'open' | 'merged' | 'closed'
  isDraft: boolean
  head: string
  branch: string
  base: string
  author: string
  /** GitHub's own word on whether it would take the merge (`CLEAN`, `BLOCKED`, `DIRTY`, ...). */
  mergeState: string
  reviews: Known<Review[]>
}

/** One check run or commit status, read for one exact commit. */
export type Check = {
  name: string
  /** The app that made it, or `status` for a commit status. */
  app: string
  /** The check suite, which ties a check run to its workflow run. */
  suite: number | null
  status: string
  conclusion: string | null
  startedAt: string
  completedAt: string
}

/** One GitHub Actions workflow run, read for one exact commit. */
export type WorkflowRun = {
  id: number
  suite: number | null
  workflow: number
  name: string
  event: string
  status: string
  conclusion: string | null
}

/** The folder's own commit and branch, and how far it stands from the pull request's head; null where git cannot say. */
export type Local = { head: string; branch: string; ahead: number | null; behind: number | null }

/** Everything read about one pull request, each part known or not on its own. */
export type Evidence = {
  pull: Pull
  /** Null for a pull request that is not the folder's own. */
  local: Local | null
  checks: Known<Check[]>
  statuses: Known<Check[]>
  runs: Known<WorkflowRun[]>
  /** The commit of the branch's last run, read only when the head has no run at all. */
  lastRunHead: string | null
}

export type Reading =
  | { kind: 'no-repository' }
  | { kind: 'no-branch'; head: string }
  | { kind: 'no-remote' }
  | { kind: 'no-pull'; branch: string }
  | { kind: 'refused'; why: string }
  | { kind: 'pull'; evidence: Evidence }

/** A reading and the moment it was finished. */
export type Stamped = { at: number; reading: Reading }

export type View = {
  read: Stamped | null
  /** The moved head the person hid the band for; a further move shows it again. */
  hidden: string | null
}

/** The gate as it stood when a merge command was sent; `read` is null while it is being read. */
export type MergeMark = { id: string; askedAt: number; pin: string | null; read: Stamped | null }

declare module 'claude-code' {
  interface PluginState {
    gate: {
      view: Shaped<View>
      isReading: boolean
      merges: Shaped<MergeMark[]>
    }
  }
}
