import type { Elements, RenderElement } from 'claude-code'

import type { AskOption, Decision, Detail, Event, Item, Line, ListVerb, Screen, Spec, TimelineOrder, View } from '../types'
import { ASK_LIMIT } from './cli'
import type { Cli } from './cli'
import type { Band, ClaimRow, Nav, TicketCheck, TimelineRow } from './model'
import {
  SECTION_KEY_PREFIX,
  STANDING_FILTERS,
  STATUSES,
  STATUS_FILTERS,
  TIMELINE_FILTERS,
  WINDOW_AFTER,
  ageOf,
  answeredAsksOf,
  bandOf,
  barLength,
  clockOf,
  countByStatus,
  countsByType,
  childrenOf,
  cut,
  dailyTouches,
  dayGroups,
  dayOf,
  documentLine,
  documentsOf,
  expiredRows,
  filterDecisions,
  electionsOf,
  filterItems,
  isPlainId,
  firstOpenable,
  groupBySeat,
  fit,
  grantOf,
  groupLinks,
  headerLine,
  headerOf,
  isRecommended,
  isUnknown,
  kindColor,
  leaseEndOf,
  leaseWords,
  linksOf,
  navStep,
  needsYou,
  nestItems,
  notesOf,
  optionsOf,
  pageCount,
  pageOf,
  prShort,
  readClaims,
  recordedStatus,
  recordsOf,
  refusalGroups,
  resumeLine,
  reviewsOf,
  rollupOf,
  rollupText,
  searchHint,
  searchTone,
  segments,
  sessionLinkLines,
  sessionsOf,
  shownPayload,
  specLine,
  specMeta,
  specMoved,
  specOf,
  specsOf,
  staleRows,
  stampOf,
  stopOf,
  stripOf,
  ticketCount,
  ticketGoLine,
  ticketRecordOf,
  ticketRoundLine,
  ticketStepsLine,
  timelineOf,
  triedOf,
  windowOf,
  sparkline,
  standingColor,
  standingGlyph,
  statusColor,
  statusGlyph,
  thousands,
  typesOf,
  unreadableDocumentLine,
  whenOf,
} from './model'

/** The elements every screen draws with; the same names on every surface. */
export type Ui = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button' | 'Input' | 'Select' | 'Link' | 'Code' | 'Markdown'>

/** What a press or a pick does; the hooks module implements it. */
export type Act = {
  go: (screen: Screen) => void
  refresh: () => void
  /** Opens an item; `siblings` is the list it was opened from, which `,` and `.` step through. */
  openItem: (id: string, siblings?: readonly string[]) => void
  /** The previous (-1) or next (1) item in the list the open item came from. */
  step: (delta: number) => void
  /** Back through the items opened from one another. */
  historyBack: () => void
  /** Scrolls the pane to the section with this key. */
  jump: (key: string) => Promise<void>
  setTimelineOrder: (order: TimelineOrder) => void
  setTimelineKind: (kind: string) => void
  toggleEvent: (eventId: number) => void
  toggleSpec: (eventId: number) => void
  back: () => void
  listWith: (type: string, status: string) => void
  setType: (type: string) => void
  setStatus: (status: string) => void
  setStanding: (standing: string) => void
  page: (delta: number) => void
  search: (words: string) => void
  verify: () => void
  toggle: (eventId: number) => void
  copy: (text: string) => void
}

/** The room the pane has (columns, window rows, the window's offset into the body), and the moment ages are counted from. */
/** What a draw knows about the screen and about how the pane reaches the ledger (`cli`, for the release commands it prints). */
export type Frame = { width: number; rows: number; now: number; offset: number; cli: Cli }

const TABS: readonly { screen: Screen; label: string; hotkey: string }[] = [
  { screen: 'home', label: 'Home', hotkey: 'h' },
  { screen: 'needs', label: 'Needs you', hotkey: 'u' },
  { screen: 'items', label: 'Items', hotkey: 'i' },
  { screen: 'seats', label: 'By seat', hotkey: 'w' },
  { screen: 'decisions', label: 'Decisions', hotkey: 'd' },
  { screen: 'search', label: 'Search', hotkey: 's' },
]

const DAY_MS = 24 * 60 * 60 * 1000
const QUICK_START = [
  'export LEDGER_DB=~/.local/share/ledger/home.db   # or set the pane\'s Database option',
  'export LEDGER_HARNESS=cli                         # required for writes: what is writing',
  'ledger new --type ticket --title "First item"',
].join('\n')

function readAgo(iso: string, now: number): string {
  const age = ageOf(iso, now)
  return age === 'now' ? 'read just now' : `read ${age} ago`
}

function tail(path: string, width: number): string {
  if (path.length <= width) return path
  return `…${path.slice(path.length - width + 1)}`
}

function stamp(event: Event): string {
  const who = [event.actor, event.harness].filter((one): one is string => one !== null && one !== '')
  return who.length === 0 ? '—' : who.join('/')
}

function idWidthOf(ids: readonly string[]): number {
  return Math.min(16, Math.max(6, ...ids.map(id => id.length)))
}

/**
 * The whole pane: tabs, a notice for each read the ledger refused, then the screen in view; with no database, the quick
 * start alone, never stale rows beneath it. Every screen draws the items through `readClaims`, so `claimed` names one
 * set on all of them.
 */
export function draw(ui: Ui, stored: View, act: Act, frame: Frame): RenderElement {
  const { Box, Text } = ui
  const view: View = { ...stored, items: stored.isSameRefresh ? readClaims(stored.items, stored.doctor) : stored.items }
  const quick = view.error !== null && isQuickStart(view.error)
  return (
    <Box flexDirection="column">
      {tabs(ui, view, act, frame)}
      {quick && quickStart(ui, view)}
      {!quick && view.error !== null && <Text color="error">{view.error}</Text>}
      {!quick && view.refused.length > 0 && refusedNotice(ui, view, frame)}
      {!quick && screen(ui, view, act, frame)}
    </Box>
  )
}

function isQuickStart(error: string): boolean {
  return error.startsWith('no database')
}

/** The reads the ledger refused, by name and reason, and under each what is missing or from an earlier read. */
function refusedNotice(ui: Ui, view: View, frame: Frame): RenderElement {
  const { Box, Text } = ui
  return (
    <Box key="refused-notice" flexDirection="column" marginTop={1}>
      {refusalGroups(view.refused, view.readAt, frame.now).map((group, index) => (
        <Box key={`refused-${index}`} flexDirection="column">
          <Text color="error">{group.line}</Text>
          {group.effects.map(effect => note(ui, `refused-${index}-${effect}`, `  ${effect}`, { dimColor: true }))}
        </Box>
      ))}
    </Box>
  )
}

/** What an empty list says: that it is empty, or, when its read never answered, that its rows are not known. */
function emptyText(view: View, verb: ListVerb, rows: string, empty: string): string {
  if (!isUnknown(view, verb)) return empty
  return isRefused(view, verb) ? `Not known: ${rows} could not be read.` : `Not known: ${rows} have not been read yet.`
}

function isRefused(view: View, verb: ListVerb): boolean {
  return view.refused.some(one => one.verb === verb)
}

function screen(ui: Ui, view: View, act: Act, frame: Frame): RenderElement {
  switch (view.screen) {
    case 'needs':
      return needs(ui, view, act, frame)
    case 'items':
      return items(ui, view, act, frame)
    case 'seats':
      return seats(ui, view, act, frame)
    case 'item':
      return item(ui, view, act, frame)
    case 'decisions':
      return decisions(ui, view, act, frame)
    case 'search':
      return search(ui, view, act, frame)
    default:
      return home(ui, view, act, frame)
  }
}

function tabs(ui: Ui, view: View, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Text } = ui
  const current = view.screen === 'item' ? 'items' : view.screen
  return (
    <Box flexDirection="column">
      <Box gap={1} flexWrap="wrap">
        {TABS.map(tab => (
          <Button
            key={`tab-${tab.screen}`}
            label={tab.label}
            hotkey={tab.hotkey}
            variant={tab.screen === current ? 'primary' : undefined}
            onPress={() => act.go(tab.screen)}
          />
        ))}
        <Button key="refresh" label="Refresh" hotkey="r" onPress={() => act.refresh()} />
        {view.loading && <Text dimColor>reading…</Text>}
        {!view.loading && view.loadedAt !== null && <Text dimColor>{readAgo(view.loadedAt, frame.now)}</Text>}
      </Box>
      {view.doctor !== null && (
        <Text dimColor>
          {tail(view.doctor.path, Math.max(20, frame.width - 12))} · schema {view.doctor.schemaVersion}
        </Text>
      )}
    </Box>
  )
}

function quickStart(ui: Ui, view: View): RenderElement {
  const { Box, Code, Text } = ui
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text bold>No ledger database yet</Text>
      <Text>{view.error ?? ''}</Text>
      <Text dimColor>The ledger creates it on the first write. From a shell:</Text>
      <Code source={QUICK_START} language="sh" />
      <Text dimColor>Then press Refresh.</Text>
    </Box>
  )
}

function sectionHeader(ui: Ui, title: string, count: string, key?: string): RenderElement {
  const { Box, Text } = ui
  return (
    <Box key={key} gap={1} marginTop={1}>
      <Text bold>{title}</Text>
      <Text dimColor>{count}</Text>
    </Box>
  )
}

/** The most claim rows Home draws under one heading; the rest are counted, never dropped silently. */
const CLAIM_ROWS = 10

/**
 * Claims that need letting go, one row each: the item id, its age or expiry, then the release command as plain text.
 * The pane runs nothing: the command is for a person to run in a shell. No rows, no section.
 */
function claimSection(ui: Ui, prefix: string, title: string, note: string, rows: readonly ClaimRow[]): RenderElement | false {
  const { Box, Text } = ui
  if (rows.length === 0) return false
  return (
    <Box key={`${prefix}-claims`} flexDirection="column">
      {sectionHeader(ui, title, `${rows.length} · ${note}`, `${prefix}-claims-header`)}
      {rows.slice(0, CLAIM_ROWS).map(one => (
        <Box key={`${prefix}-${one.itemId}`} gap={2} flexWrap="wrap">
          <Text bold>{one.itemId}</Text>
          <Text dimColor>{one.when}</Text>
          <Text>{one.command ?? (isPlainId(one.itemId) ? 'no command shown: the database path is not known' : 'no command shown: the id is not a plain word')}</Text>
        </Box>
      ))}
      {rows.length > CLAIM_ROWS && (
        <Text dimColor>{`and ${rows.length - CLAIM_ROWS} more: ledger doctor --json lists them all`}</Text>
      )}
    </Box>
  )
}

function home(ui: Ui, view: View, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Text } = ui
  const all = view.items
  // Nothing was ever read: the notice above says so, and a page of zeros would say something else.
  if (Object.keys(view.readAt).length === 0 && !view.loading && view.refused.length > 0) return <Box />
  const byType = countsByType(all)
  const largest = byType[0]?.total ?? 0
  const labelWidth = Math.min(12, Math.max(5, ...byType.map(row => row.type.length)))
  // label, bar, count: the bar takes what the room allows, 8 to 36 cells.
  const barWidth = Math.max(8, Math.min(36, frame.width - labelWidth - 7))
  const counts = countByStatus(all)
  const openDecisions = all.filter(one => one.type === 'decision' && one.status === 'open').length
  const expired = view.doctor?.expiredClaims.length ?? 0
  const touches = dailyTouches(all, frame.now, 30)
  const peak = Math.max(0, ...touches)
  const peakIndex = touches.lastIndexOf(peak)
  const peakDay = dayOf(new Date(frame.now - (touches.length - 1 - peakIndex) * DAY_MS).toISOString())
  const claimed = all.filter(one => one.status === 'claimed')
  const verify = view.verify
  const search = view.doctor?.search ?? null
  const tone = search === null ? 'ok' : searchTone(search)
  const hint = search === null ? null : searchHint(search, Math.max(20, frame.width - 2))
  const lapsed = expiredRows(view.doctor, frame.now, frame.cli)
  const stale = staleRows(view.doctor, frame.now, frame.cli)

  return (
    <Box flexDirection="column">
      <Box gap={1} marginTop={1}>
        <Text bold>Chain</Text>
        {verify === null && <Text dimColor>not verified this session</Text>}
        {verify !== null && (
          <Text color={verify.ok ? 'success' : 'error'}>
            {verify.ok ? '●' : '✗'} {verify.message}
          </Text>
        )}
        {verify !== null && <Text dimColor>{ageOf(verify.at, frame.now)} ago</Text>}
        <Button key="verify" label={view.verifying ? 'Verifying…' : 'Verify'} hotkey="v" onPress={() => act.verify()} />
      </Box>
      {search !== null && (
        <Box flexDirection="column">
          <Box gap={1}>
            <Text bold>Search index</Text>
            {/* Information (the next search brings the index up to date) is dim; only a real fault is a warning. */}
            <Text {...(tone === 'ok' ? { color: 'success' } : tone === 'warn' ? { color: 'warning' } : { dimColor: true })}>
              ● {search.status}
              {search.behind > 0 ? ` by ${thousands(search.behind)} ${search.behind === 1 ? 'event' : 'events'}` : ''}
            </Text>
          </Box>
          {hint !== null && (
            <Text dimColor>{hint}</Text>
          )}
        </Box>
      )}

      {sectionHeader(ui, 'Items', isUnknown(view, 'query') ? '–' : thousands(all.length))}
      {all.length === 0 && !view.loading && <Text dimColor>{emptyText(view, 'query', 'the items', 'The ledger has no items yet.')}</Text>}
      {byType.map(row => {
        const length = barLength(row.total, largest, barWidth)
        const present = STATUSES.filter(status => row.counts[status] > 0)
        const legendWidth = present.reduce((sum, status) => sum + 3 + String(row.counts[status]).length + status.length, 0)
        const inline = labelWidth + 1 + barWidth + 1 + 4 + 2 + legendWidth <= frame.width
        const legend = present.map(status => (
          <Box key={`${row.type}-${status}-count`}>
            <Text color={statusColor(status)}>{statusGlyph(status)}</Text>
            <Text dimColor>
              {' '}
              {row.counts[status]} {status}
            </Text>
          </Box>
        ))
        return (
          <Box key={`type-${row.type}`} flexDirection="column">
            <Box gap={1}>
              <Button key={`type-button-${row.type}`} plain dimColor onPress={() => act.listWith(row.type, 'all')}>
                {fit(row.type, labelWidth)}
              </Button>
              <Box>
                {segments(row.counts, length).map(segment => (
                  <Text key={`${row.type}-${segment.status}`} color={statusColor(segment.status)}>
                    {'█'.repeat(segment.cells)}
                  </Text>
                ))}
                <Text dimColor>{'░'.repeat(Math.max(0, barWidth - length))}</Text>
              </Box>
              <Text>{String(row.total).padStart(4)}</Text>
              {inline && <Box gap={1}>{legend}</Box>}
            </Box>
            {!inline && (
              <Box gap={1} paddingLeft={labelWidth + 1}>
                {legend}
              </Box>
            )}
          </Box>
        )
      })}

      <Box gap={3} marginTop={1} flexWrap="wrap">
        <Button key="tile-ready" plain onPress={() => act.listWith('all', 'ready')}>
          <Text bold>{isUnknown(view, 'ready') ? '–' : String(view.ready.length)}</Text> ready
        </Button>
        <Button key="tile-blocked" plain onPress={() => act.listWith('all', 'blocked')}>
          <Text bold>{isUnknown(view, 'query') ? '–' : String(counts.blocked)}</Text> blocked
        </Button>
        <Button key="tile-decisions" plain onPress={() => act.listWith('decision', 'open')}>
          <Text bold>{isUnknown(view, 'query') ? '–' : String(openDecisions)}</Text> open decisions
        </Button>
        <Button key="tile-claimed" plain onPress={() => act.listWith('all', 'claimed')}>
          <Text bold>{isUnknown(view, 'query') ? '–' : String(counts.claimed)}</Text> claimed
        </Button>
        {expired > 0 && (
          <Button key="tile-expired" plain onPress={() => act.go('needs')}>
            <Text color="error">{String(expired)} expired claims</Text>
          </Button>
        )}
      </Box>

      {view.doctor?.expiredUnread !== undefined && note(ui, 'expired-unread', cut(`Expired claims not known: ${view.doctor.expiredUnread}`, Math.max(20, frame.width - 2)), { color: 'warning' })}
      {claimSection(ui, 'expired', 'Expired claims', 'run to release, in a shell; the pane writes nothing', lapsed)}
      {claimSection(ui, 'stale', 'Stale claims', 'no lease, older than 7 days; run to release, in a shell', stale)}

      {!isUnknown(view, 'query') && sectionHeader(ui, 'Activity', 'items touched per day, last 30 days')}
      {!isUnknown(view, 'query') && (() => {
        const caption = `peak ${peak} on ${peakDay} · today ${touches[touches.length - 1] ?? 0}`
        const beside = touches.length + 1 + caption.length <= frame.width
        return (
          <Box flexDirection={beside ? 'row' : 'column'} gap={beside ? 1 : 0}>
            <Text color="claude">{sparkline(touches)}</Text>
            <Text dimColor>{caption}</Text>
          </Box>
        )
      })()}

      {claimed.length > 0 && sectionHeader(ui, 'Claimed now', String(claimed.length))}
      {claimed.map(one => itemRow(ui, one, act, frame, 'claim', idWidthOf(claimed.map(each => each.id)), one.claim ?? one.owner ?? '—', claimed.map(each => each.id)))}
    </Box>
  )
}

/** One pressable row: status dot, age, id, a dim detail, the title. */
function itemRow(ui: Ui, one: Item, act: Act, frame: Frame, prefix: string, idWidth: number, detail: string, siblings?: readonly string[], nested?: { depth: number; count: string | null }): RenderElement {
  const { Button, Text } = ui
  const detailWidth = 10
  const indent = nested === undefined ? '' : '  '.repeat(Math.min(nested.depth, 4))
  const count = nested === undefined || nested.count === null ? '' : `${nested.count} `
  const titleWidth = Math.max(10, frame.width - (2 + 5 + idWidth + 1 + detailWidth + 1) - 1 - indent.length - count.length)
  return (
    <Button key={`${prefix}-${one.id}`} plain onPress={() => act.openItem(one.id, siblings)}>
      <Text color={statusColor(one.status)}>{statusGlyph(one.status)}</Text> <Text dimColor>{fit(ageOf(one.updatedAt, frame.now), 4)}</Text>{' '}
      {fit(one.id, idWidth)} <Text dimColor>{fit(detail, detailWidth)}</Text> {indent}
      {count !== '' && <Text dimColor>{count}</Text>}
      {cut(one.title, titleWidth)}
    </Button>
  )
}

function needs(ui: Ui, view: View, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Text } = ui
  const found = needsYou(view.items, view.doctor)
  const limit = Math.max(5, Math.floor((frame.rows - 10) / 3))
  const asks = view.asks
  // From an older ledger, which lists no asks, the open decision items stand in for them.
  const waiting = asks.hasVerb ? asks.rows.map(one => one.itemId) : found.decisions.map(one => one.id)
  const order = [...waiting, ...[...found.blocked, ...found.claimed].map(one => one.id)]
  const idWidth = idWidthOf(order.concat(found.expired.map(one => one.itemId)))

  // Without doctor's word an ended lease cannot be told from a running one, so this block does not claim there is none.
  const unread = isUnknown(view, 'doctor') ? (isRefused(view, 'doctor') ? 'doctor could not be read' : 'doctor has not been read yet') : view.doctor?.expiredUnread
  const noExpired = unread === undefined ? 'No claim has outlived its lease.' : `Not known: ${unread}. A claim above may have ended.`

  const block = (title: string, rows: Item[], prefix: string, type: string, status: string, empty: string): RenderElement => (
    <Box flexDirection="column">
      {sectionHeader(ui, title, rows.length === 0 ? '' : `${rows.length} · oldest first`)}
      {rows.length === 0 && <Text dimColor>{emptyText(view, 'query', 'the items', empty)}</Text>}
      {rows.slice(0, limit).map(one => itemRow(ui, one, act, frame, prefix, idWidth, one.status === 'claimed' ? (one.claim ?? one.owner ?? '—') : one.type, order))}
      {rows.length > limit && (
        <Button key={`${prefix}-more`} plain dimColor onPress={() => act.listWith(type, status)}>
          {`and ${rows.length - limit} more in Items`}
        </Button>
      )}
    </Box>
  )

  return (
    <Box flexDirection="column">
      {asks.hasVerb ? openAsks(ui, view, act, frame, idWidth, order) : note(ui, 'asks-older', 'This ledger does not list open asks (0.7.0 does), so open decision items are shown instead.', { color: 'warning' })}
      {!asks.hasVerb && block('Open decisions', found.decisions, 'decision', 'decision', 'open', 'Nothing waits on a decision.')}
      {block('Blocked', found.blocked, 'blocked', 'all', 'blocked', 'Nothing is blocked.')}
      {block('Claimed', found.claimed, 'claimed', 'all', 'claimed', 'Nothing is claimed.')}
      {sectionHeader(ui, 'Expired claims', found.expired.length === 0 ? '' : String(found.expired.length))}
      {found.expired.length === 0 && <Text dimColor>{noExpired}</Text>}
      {found.expired.map(one => (
        <Button key={`expired-${one.itemId}`} plain onPress={() => act.openItem(one.itemId, found.expired.map(each => each.itemId))}>
          <Text color="error">✖</Text> {fit(one.itemId, idWidth)} <Text dimColor>{one.holder}</Text> lease ended {one.expiresAt === '' ? '' : ageOf(one.expiresAt, frame.now)} ago
        </Button>
      ))}
    </Box>
  )
}

/** What an ask reads when its event names nobody, or could not be read. */
const NO_ASKER = 'not reported'
const ASKER_WIDTH = 14

/**
 * Every open ask, oldest first and paged to the pane: how long it has waited, its item, who asked, the item's title and
 * under it the question. Keyed by the ask, since one item can wait on several; a row opens its item.
 */
function openAsks(ui: Ui, view: View, act: Act, frame: Frame, idWidth: number, order: readonly string[]): RenderElement {
  const { Box, Button, Text } = ui
  const { rows, isCut, names } = view.asks
  const size = Math.max(3, Math.floor((frame.rows - 10) / 4))
  const pages = pageCount(rows.length, size)
  const page = Math.min(view.page, pages - 1)
  const titleWidth = Math.max(10, frame.width - (2 + 5 + idWidth + 1 + ASKER_WIDTH + 1) - 1)
  const count = `${isCut ? 'at least ' : ''}${thousands(rows.length)} · oldest first${pages > 1 ? ` · page ${page + 1} of ${pages}` : ''}`
  return (
    <Box key="asks" flexDirection="column">
      {sectionHeader(ui, 'Open asks', rows.length === 0 ? '' : count)}
      {rows.length === 0 && <Text dimColor>{emptyText(view, 'questions', 'the open asks', 'No ask is open.')}</Text>}
      {isCut && note(ui, 'asks-cut', `The newest asks are missing: the ledger lists ${thousands(ASK_LIMIT)} at most.`, { color: 'warning' })}
      {pages > 1 && (
        <Box gap={1}>
          <Button key="asks-next" label="Next" hotkey="j" onPress={() => act.page(Math.min(page + 1, pages - 1) - view.page)} />
          <Button key="asks-prev" label="Prev" hotkey="k" onPress={() => act.page(Math.max(page - 1, 0) - view.page)} />
        </Box>
      )}
      <Box flexDirection="column" mono>
        {pageOf(rows, page, size).map(one => (
          <Box key={`ask-row-${one.eventId}`} flexDirection="column">
            <Button key={`ask-${one.eventId}`} plain onPress={() => act.openItem(one.itemId, order)}>
              <Text color="claude">?</Text> <Text dimColor>{fit(ageOf(one.askedAt, frame.now), 4)}</Text> {fit(one.itemId, idWidth)}{' '}
              <Text dimColor>{fit(names[String(one.eventId)] || NO_ASKER, ASKER_WIDTH)}</Text> {cut(one.title, titleWidth)}
            </Button>
            {one.question.trim() !== '' && one.question !== one.title && <Text dimColor>{'       '}{cut(one.question.trim(), Math.max(10, frame.width - 9))}</Text>}
          </Box>
        ))}
      </Box>
    </Box>
  )
}

function items(ui: Ui, view: View, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Select, Text } = ui
  const list = filterItems(view.items, view.ready, view.typeFilter, view.statusFilter)
  const size = Math.max(5, frame.rows - 7)
  // Children sit under their anchor, so the list pages over these rows, not over the flat list.
  const rows = nestItems(list, view.items, view.statusFilter !== 'closed')
  const pages = pageCount(rows.length, size)
  const page = Math.min(view.page, pages - 1)
  const shown = pageOf(rows, page, size)
  const idWidth = idWidthOf(shown.flatMap(row => (row.kind === 'item' ? [row.item.id] : [])))
  const order = rows.flatMap(row => (row.kind === 'item' ? [row.item.id] : []))
  const types = typesOf(view.items)
  return (
    <Box flexDirection="column">
      <Box gap={2} marginTop={1} flexWrap="wrap">
        <Select
          key="type"
          label="Type"
          options={[{ label: 'all', value: 'all' }, ...types.map(type => ({ label: type, value: type }))]}
          value={types.includes(view.typeFilter) ? view.typeFilter : 'all'}
          onSelect={value => act.setType(value)}
        />
        <Select
          key="status"
          label="Status"
          options={STATUS_FILTERS.map(status => ({ label: status, value: status }))}
          value={view.statusFilter}
          onSelect={value => act.setStatus(value)}
        />
      </Box>
      <Box gap={1}>
        <Text dimColor>
          {thousands(list.length)} {list.length === 1 ? 'item' : 'items'}
          {pages > 1 ? ` · page ${page + 1} of ${pages}` : ''}
        </Text>
        {pages > 1 && <Button key="next" label="Next" hotkey="j" onPress={() => act.page(1)} />}
        {pages > 1 && <Button key="prev" label="Prev" hotkey="k" onPress={() => act.page(-1)} />}
      </Box>
      {list.length === 0 && <Text dimColor>{view.statusFilter === 'ready' && isUnknown(view, 'ready') ? emptyText(view, 'ready', 'the ready items', '') : emptyText(view, 'query', 'the items', 'No items match.')}</Text>}
      {shown.map(row =>
        row.kind === 'fold' ? (
          note(ui, `fold-${row.anchorId}`, `${'  '.repeat(Math.min(row.depth, 4))}and ${row.closed} closed`, { dimColor: true })
        ) : (
          itemRow(ui, row.item, act, frame, 'row', idWidth, row.item.status === 'claimed' ? (row.item.claim ?? row.item.type) : row.item.type, order, {
            depth: row.depth,
            count: row.rollup === null ? null : rollupText(row.rollup),
          })
        ),
      )}
    </Box>
  )
}

/**
 * Claimed items under one heading per seat, the claim label as the ledger reports it, each row opening its item (whose
 * Now and Links sections copy a resume line for every session it names). A claimed item with no usable label sits
 * under its own heading, never under a guessed seat. Unclaimed items are not here: they stay in Items.
 */
function seats(ui: Ui, view: View, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Text } = ui
  const grouped = groupBySeat(view.items)
  const order = [...grouped.seats.flatMap(group => group.items), ...grouped.unlabelled].map(one => one.id)
  const idWidth = idWidthOf(order)
  const seatCount = grouped.seats.length
  return (
    <Box flexDirection="column">
      <Box gap={1} marginTop={1} flexWrap="wrap">
        <Text key="seats-count" dimColor>
          {thousands(order.length)} claimed {order.length === 1 ? 'item' : 'items'} · {seatCount} {seatCount === 1 ? 'seat' : 'seats'}
        </Text>
        <Button key="seats-unclaimed" plain dimColor onPress={() => act.listWith('all', 'all')}>
          Unclaimed items are in Items
        </Button>
      </Box>
      {order.length === 0 && <Text dimColor>{emptyText(view, 'query', 'the items', 'Nothing is claimed.')}</Text>}
      {grouped.seats.map((group, index) => (
        <Box key={`seat-${index}`} flexDirection="column">
          {sectionHeader(ui, cut(group.seat, Math.max(10, frame.width - 8)), String(group.items.length), `seat-heading-${index}`)}
          {group.items.map(one => itemRow(ui, one, act, frame, `seat-${index}`, idWidth, one.type, order))}
        </Box>
      ))}
      {grouped.unlabelled.length > 0 && sectionHeader(ui, 'Claimed, no seat label', String(grouped.unlabelled.length), 'seat-heading-none')}
      {grouped.unlabelled.map(one => itemRow(ui, one, act, frame, 'seat-none', idWidth, one.type, order))}
    </Box>
  )
}

function lineRows(ui: Ui, prefix: string, rows: readonly Line[], frame: Frame): RenderElement[] {
  const { Box, Link, Text } = ui
  return rows.map((line, index) => (
    <Box key={`${prefix}-${index}`} gap={1}>
      <Text dimColor>·</Text>
      {line.href !== null ? <Link href={line.href} label={cut(line.text, frame.width - 12)} /> : <Text>{cut(line.text, frame.width - 12)}</Text>}
      {line.eventId !== null && <Text dimColor>#{line.eventId}</Text>}
    </Box>
  ))
}

function section(ui: Ui, title: string, rows: readonly Line[], prefix: string, frame: Frame): RenderElement | false {
  const { Box } = ui
  if (rows.length === 0) return false
  return (
    <Box flexDirection="column">
      {sectionHeader(ui, title, String(rows.length))}
      {lineRows(ui, prefix, rows, frame)}
    </Box>
  )
}

/** What the log would have drawn, said once, so a failed read never looks like an item with nothing on it. */
function eventsFailed(ui: Ui, d: Detail): RenderElement {
  const { Box, Text } = ui
  const moved = /moved while reading|moving/i.test(d.eventsError ?? '')
  return (
    <Box key="events-failed" flexDirection="column" marginTop={1}>
      <Text color="error">could not read the events of {d.id}: {moved ? 'the ledger moved while reading; press r' : (d.eventsError ?? '')}</Text>
      <Text dimColor>The stop stamp, spec, documents, decisions, records, reviews, tried, notes, links and timeline come from them and are not shown. Press r to read again.</Text>
    </Box>
  )
}

/** One line under its own key: a Text takes no key the engine or a test can address, a Box does. */
function note(ui: Ui, key: string, content: string, style: { dimColor?: boolean; color?: string } = {}): RenderElement {
  const { Box, Text } = ui
  return (
    <Box key={key}>
      <Text {...style}>{content}</Text>
    </Box>
  )
}

/** One line in a section the events feed, when they could not be read: the section stays and says so. */
function unread(ui: Ui, key: string): RenderElement {
  return note(ui, key, 'not shown: the events could not be read (press r)', { dimColor: true })
}

function askOptions(ui: Ui, askedEventId: number | null, d: Detail, fromCard: readonly AskOption[], recommendation: string): RenderElement | false {
  const { Box, Text } = ui
  const options = optionsOf(d.events, askedEventId) ?? fromCard
  if (options.length === 0) return false
  return (
    <Box key="options" flexDirection="column">
      <Text dimColor>  options:</Text>
      {options.map((option, index) => (
        <Text key={`option-${index}`}>
          {'    '}
          {String.fromCharCode(65 + (index % 26))}) {option.label}
          {option.description !== '' ? ` — ${option.description}` : ''}
          {isRecommended(option, index, recommendation) ? '  ◀ recommended' : ''}
        </Text>
      ))}
    </Box>
  )
}

function copyButton(ui: Ui, key: string, text: string, act: Act): RenderElement {
  const { Button } = ui
  return <Button key={key} label="Copy" onPress={() => act.copy(text)} />
}

/** Copies a resume line; the line is text handed to the engine's copy and nothing else. */
function resumeButton(ui: Ui, key: string, line: string, act: Act): RenderElement {
  const { Button } = ui
  return <Button key={key} label="Copy resume line" onPress={() => act.copy(line)} />
}

/** The item's distinct sessions in Now, each with its own copy; one dim line when none is recorded. */
function sessionRows(ui: Ui, d: Detail, act: Act): RenderElement {
  const { Box, Text } = ui
  if (d.eventsError !== null) return unread(ui, 'sessions-unread')
  const sessions = sessionsOf(d.events)
  if (sessions.length === 0) return note(ui, 'sessions-none', 'no sessions recorded', { dimColor: true })
  return (
    <Box key="sessions" flexDirection="column">
      <Text dimColor>sessions {sessions.length}</Text>
      {sessions.map((one, index) => (
        <Box key={`session-${index}`} gap={1}>
          {one.line !== null ? <Text>  {one.session}</Text> : <Text dimColor>  session id unusable</Text>}
          {one.line !== null && resumeButton(ui, `copy-resume-session-${index}`, one.line, act)}
          <Text dimColor>#{one.eventId}</Text>
        </Box>
      ))}
    </Box>
  )
}

function stopRows(ui: Ui, d: Detail, act: Act): RenderElement {
  const { Box, Link, Text } = ui
  const stop = stopOf(d.events)
  if (stop === null) {
    return note(ui, 'stop-none', 'stop   none recorded', { dimColor: true })
  }
  return (
    <Box key="stop" flexDirection="column">
      <Box gap={1}>
        <Text dimColor>stop  </Text>
        {stop.phase !== '' && <Text dimColor>{stop.phase} ·</Text>}
        <Text>{stop.point}</Text>
        <Text dimColor>#{stop.eventId}</Text>
      </Box>
      {stop.skills.length > 0 && <Text dimColor>  skills: {stop.skills.join(', ')}</Text>}
      {stop.refs.map((ref, index) => (
        <Box key={`stop-ref-${index}`} gap={1}>
          <Text dimColor>  ref</Text>
          {/^https?:\/\/\S+$/.test(ref) ? <Link href={ref} label={ref} /> : <Text>{ref}</Text>}
          {copyButton(ui, `copy-ref-${index}`, ref, act)}
        </Box>
      ))}
    </Box>
  )
}

/** A blocker is an item id the card names; when the pane holds that item it is a row that opens it. */
function blockerRows(ui: Ui, view: View, d: Detail, act: Act, frame: Frame, band: Band): RenderElement {
  const { Box, Button, Text } = ui
  if (d.blockers.length === 0) {
    return note(ui, 'blockers-none', 'blockers none', { dimColor: true })
  }
  const known = new Map(view.items.map(one => [one.id, one]))
  return (
    <Box key="blockers" flexDirection="column">
      <Text dimColor>blockers {d.blockers.length}</Text>
      {d.blockers.map((line, index) => {
        const id = line.text.trim().split(/\s+/)[0] ?? ''
        const one = known.get(id)
        if (one === undefined) return <Text key={`blocker-${index}`}>{'  '}{cut(line.text, frame.width - 4)}</Text>
        return (
          <Button key={`blocker-${index}`} plain onPress={() => act.openItem(one.id)}>
            {'  '}
            <Text color={statusColor(one.status)}>{statusGlyph(one.status)}</Text> {one.id} {cut(one.title, Math.max(10, frame.width - one.id.length - (band === 'narrow' ? 8 : 10)))}
          </Button>
        )
      })}
    </Box>
  )
}

function nowSection(ui: Ui, view: View, d: Detail, act: Act, frame: Frame, band: Band): RenderElement {
  const { Box, Text } = ui
  const lease = d.eventsError === null ? leaseWords(leaseEndOf(d, frame.now), frame.now) : null
  return (
    <Box key="now" flexDirection="column">
      {sectionHeader(ui, 'Now', '', `${SECTION_KEY_PREFIX}now`)}
      {lease !== null && lease.ended && note(ui, 'lease-ended', 'lease ended; a takeover may claim it', { color: 'error' })}
      <Box gap={1}>
        <Text dimColor>next  </Text>
        {d.nextStep !== '' ? <Text>{d.nextStep}</Text> : <Text dimColor>none recorded</Text>}
      </Box>
      {d.eventsError === null ? stopRows(ui, d, act) : unread(ui, 'stop-unread')}
      {sessionRows(ui, d, act)}
      {d.claim !== null && note(ui, 'claim', `claimed by ${d.claim}${lease === null ? '' : ` · ${lease.text}`}`, { color: lease !== null && lease.ended ? 'error' : 'warning' })}
      {d.questions.length === 0 && note(ui, 'asks-none', 'asks   none open', { dimColor: true })}
      {d.questions.length > 0 && <Text dimColor>asks {d.questions.length} open</Text>}
      {d.questions.map((q, index) => (
        <Box key={`q-${index}`} flexDirection="column" marginBottom={1}>
          <Box gap={1}>
            <Text color="claude">?</Text>
            <Text>{q.question}</Text>
          </Box>
          {q.added !== '' && <Text dimColor>  asked {q.added}</Text>}
          {q.ask !== '' && q.ask !== q.question && <Text dimColor>  {q.ask}</Text>}
          {askOptions(ui, q.askedEventId, d, q.options, q.recommendation)}
          {q.recommendation !== '' && <Text dimColor>  recommendation: {q.recommendation}</Text>}
          {q.fallback !== '' && <Text dimColor>  default: {q.fallback}</Text>}
          {q.unblocks !== '' && <Text dimColor>  unblocks: {q.unblocks}</Text>}
          {q.effort !== '' && <Text dimColor>  effort: {q.effort}</Text>}
          {q.askedEventId !== null && <Text dimColor>  #{q.askedEventId}</Text>}
        </Box>
      ))}
      {blockerRows(ui, view, d, act, frame, band)}
      {section(ui, 'Duplicated by', d.duplicatedBy, 'duplicate', frame)}
      {section(ui, 'Progress', d.progress, 'progress', frame)}
    </Box>
  )
}

/** The children of the open item, between Now and Decisions: nothing is drawn for an item with none. */
function childrenSection(ui: Ui, view: View, d: Detail, act: Act, frame: Frame, band: Band): RenderElement | false {
  const { Box, Button, Text } = ui
  const kids = childrenOf(d.id, view.items)
  const rollup = rollupOf(d.id, view.items)
  if (kids.length === 0 || rollup === null) return false
  const idWidth = idWidthOf(kids.map(one => one.id))
  return (
    <Box key="children" flexDirection="column">
      {sectionHeader(ui, 'Children', rollupText(rollup), `${SECTION_KEY_PREFIX}children`)}
      {kids.map(one => (
        <Button key={`child-${one.id}`} plain onPress={() => act.openItem(one.id)}>
          <Text color={statusColor(one.status)}>{statusGlyph(one.status)}</Text> {fit(one.id, idWidth)}{' '}
          <Text dimColor>{fit(one.claim ?? '—', 10)}</Text> {cut(one.title, Math.max(10, frame.width - idWidth - (band === 'narrow' ? 18 : 20)))}
        </Button>
      ))}
    </Box>
  )
}

function decisionsSection(ui: Ui, d: Detail): RenderElement {
  const { Box, Text } = ui
  if (d.eventsError !== null) {
    return (
      <Box key="decisions" flexDirection="column">
        {sectionHeader(ui, 'Decisions', '?', `${SECTION_KEY_PREFIX}decisions`)}
        {unread(ui, 'decisions-unread')}
      </Box>
    )
  }
  const elections = [...electionsOf(d.events)].reverse()
  const answered = answeredAsksOf(d.events)
  const records = [...recordsOf(d.events)].reverse()
  const here = new Set(d.events.map(one => one.id))
  return (
    <Box key="decisions" flexDirection="column">
      {sectionHeader(ui, 'Decisions', elections.length + records.length === 0 ? '–' : String(elections.length + records.length), `${SECTION_KEY_PREFIX}decisions`)}
      {elections.length + records.length + answered.length === 0 && note(ui, 'decisions-none', 'no decisions on this item', { dimColor: true })}
      {elections.map(one => {
        const grant = grantOf(d.events, one.eventId)
        return (
          <Box key={`election-${one.eventId}`} flexDirection="column" marginBottom={1}>
            <Box gap={1}>
              <Text color="claude">●</Text>
              <Text>{one.question === '' ? one.chosen : `${one.question} → ${one.chosen}`}</Text>
              <Text dimColor>{dayOf(one.recordedAt)}</Text>
              {grant !== '' && <Text dimColor>{grant}</Text>}
              <Text dimColor>#{one.eventId}</Text>
            </Box>
            {one.chosenDescription !== '' && <Text dimColor>  {one.chosenDescription}</Text>}
            {one.rejected.length > 0 && <Text dimColor>  rejected: {one.rejected.join(' | ')}</Text>}
            {one.scope !== '' && <Text dimColor>  scope: {one.scope}</Text>}
            {(one.quoteRef !== null || one.quotes.length > 0) && (
              <Text dimColor>
                {'  '}on these words:
                {one.quoteRef === null ? '' : ` #${one.quoteRef}${here.has(one.quoteRef) ? '' : ' (not on this item; needs events --id, LP6-5)'}`}
                {one.quotes.length > 0 ? ` ${one.quotes.map(quote => `"${quote}"`).join(' ')}` : ''}
              </Text>
            )}
          </Box>
        )
      })}

      {answered.length > 0 && <Text dimColor>asks answered {answered.length}</Text>}
      {answered.map(one => (
        <Box key={`answered-${one.askedEventId}`} gap={1}>
          <Text dimColor>·</Text>
          <Text dimColor>{one.question} → {one.chosen}</Text>
          <Text dimColor>#{one.askedEventId} · #{one.electionId}</Text>
        </Box>
      ))}

      {records.length > 0 && <Text dimColor>decision records {records.length}</Text>}
      {records.map(one => (
        <Box key={`record-${one.eventId}`} flexDirection="column" marginBottom={1}>
          <Box gap={1}>
            <Text color={standingColor(one.standing)}>{standingGlyph(one.standing)}</Text>
            <Text dimColor>{one.standing}</Text>
            <Text>{one.who}{one.whoKind !== '' ? ` (${one.whoKind})` : ''}</Text>
            {one.relayedBy !== '' && <Text dimColor>relayed by {one.relayedBy}</Text>}
            {one.phase !== '' && <Text dimColor>{one.phase}</Text>}
            <Text dimColor>{dayOf(one.recordedAt)}</Text>
            <Text dimColor>#{one.eventId}</Text>
          </Box>
          <Text>  {one.effect}</Text>
          {one.verbatim !== '' && <Text dimColor>  words: {one.verbatim}</Text>}
          {one.tags.length > 0 && <Text dimColor>  {one.tags.join(' ')}</Text>}
          {one.evidence !== '' && <Text dimColor>  cites: {one.evidence}</Text>}
          {one.supersededBy !== null && <Text dimColor>  superseded by #{one.supersededBy}</Text>}
          {one.result !== '' && <Text dimColor>  result: {one.result}{one.resultEvidence !== '' ? ` (${one.resultEvidence})` : ''}</Text>}
        </Box>
      ))}
      {note(ui, 'tagged-here', 'records tagged here from other items need ledger links (LP6-3)', { dimColor: true })}
    </Box>
  )
}

function linksSection(ui: Ui, view: View, d: Detail, act: Act, frame: Frame, band: Band): RenderElement {
  const { Box, Button, Link, Text } = ui
  if (d.eventsError !== null) {
    return (
      <Box key="links" flexDirection="column">
        {sectionHeader(ui, 'Links', '?', `${SECTION_KEY_PREFIX}links`)}
        {unread(ui, 'links-unread')}
      </Box>
    )
  }
  const links = groupLinks(linksOf(d.events))
  const sessionLines = sessionLinkLines(d.events)
  const known = new Map(view.items.map(one => [one.id, one]))
  return (
    <Box key="links" flexDirection="column">
      {sectionHeader(ui, 'Links', links.length === 0 ? '–' : String(links.length), `${SECTION_KEY_PREFIX}links`)}
      {links.length === 0 && note(ui, 'links-none', `no links; link with: ledger link ${d.id} --rel pr --target <url>`, { dimColor: true })}
      {links.length > 0 && <Text dimColor>out</Text>}
      {links.map(one => {
        const target = one.rel === 'pr' ? prShort(one.target) : one.target
        const other = known.get(one.target)
        return (
          <Box key={`link-${one.eventId}-${one.rel}`} gap={1}>
            <Text dimColor>{fit(one.rel, 10)}</Text>
            {other !== undefined ? (
              <Button key={`link-item-${one.eventId}`} plain onPress={() => act.openItem(other.id)}>
                <Text color={statusColor(other.status)}>{statusGlyph(other.status)}</Text> {other.id}{' '}
                {band === 'wide' ? other.title : cut(other.title, Math.max(10, frame.width - other.id.length - 20))}
              </Button>
            ) : one.href !== null ? (
              <Link href={one.href} label={target} />
            ) : (
              <Text>{target}</Text>
            )}
            {one.copyText !== null && copyButton(ui, `copy-link-${one.eventId}`, one.copyText, act)}
            {one.rel === 'session' && sessionLinkCopy(ui, one.eventId, sessionLines.get(one.eventId) ?? null, act)}
            <Text dimColor>#{one.eventId}</Text>
          </Box>
        )
      })}
      {note(ui, 'links-in', 'in: related items need ledger links (LP6-3)', { dimColor: true })}
      {note(ui, 'links-docs', 'documents: listed under Documents (m)', { dimColor: true })}
    </Box>
  )
}

/** A session link's copy of its resume line, or the word that its target cannot be resumed. */
function sessionLinkCopy(ui: Ui, eventId: number, line: string | null, act: Act): RenderElement {
  if (line === null) return note(ui, `link-session-unusable-${eventId}`, 'session id unusable', { dimColor: true })
  return resumeButton(ui, `copy-resume-link-${eventId}`, line, act)
}

function provenance(ui: Ui, event: Event, act: Act): RenderElement {
  const { Box, Text } = ui
  return (
    <Box key={`provenance-${event.id}`} flexDirection="column">
      <Text dimColor>#{event.id} {event.kind}</Text>
      <Text dimColor>  actor {event.actor ?? '—'} · harness {event.harness ?? '—'} · model {event.model ?? '—'}</Text>
      {event.session === null && event.badSession !== true && <Text dimColor>  session —</Text>}
      {(event.session !== null || event.badSession === true) && (
        <Box key={`provenance-session-${event.id}`} gap={1}>
          {resumeLine(event.session) === null ? <Text dimColor>  session id unusable</Text> : <Text dimColor>  session {event.session}</Text>}
          {resumeLine(event.session) !== null && resumeButton(ui, `copy-resume-event-${event.id}`, resumeLine(event.session) ?? '', act)}
        </Box>
      )}
      <Text dimColor>  time {stampOf(event.recordedAt)}</Text>
      <Text dimColor>  key {event.idempotencyKey === '' ? '—' : event.idempotencyKey}</Text>
      <Text dimColor>  hash {event.hash === '' ? '—' : event.hash}</Text>
    </Box>
  )
}

function timelineRow(ui: Ui, row: TimelineRow, open: boolean, act: Act, frame: Frame, band: Band): RenderElement {
  const { Box, Button, Code, Text } = ui
  const id = `#${row.id}`.padStart(7)
  const time = clockOf(row.at, band === 'wide')
  const elapsed = row.elapsed === null ? '' : ` · ${row.elapsed}`
  const color = kindColor(row.kind, row.summary)
  const modelWidth = band === 'wide' ? 15 : 0
  const fixed = 7 + 1 + time.length + 1 + 18 + 1 + 20 + 1 + modelWidth
  const summaryWidth = Math.max(16, frame.width - fixed - elapsed.length - 1)
  const wide = band === 'wide'
  return (
    <Box key={`event-${row.id}`} flexDirection="column">
      {band === 'narrow' ? (
        <Box flexDirection="column">
          <Button key={`event-row-${row.id}`} plain onPress={() => act.toggleEvent(row.id)}>
            <Text dimColor>{id}</Text> <Text dimColor>{time}</Text> <Text color={color}>{cut(row.kind, 18)}</Text> <Text dimColor>{cut(row.actor === '' ? '—' : row.actor, Math.max(6, frame.width - 36))}</Text>
          </Button>
          <Text>{'  '}{cut(row.summary + elapsed, Math.max(10, frame.width - 3))}</Text>
        </Box>
      ) : (
        <Button key={`event-row-${row.id}`} plain onPress={() => act.toggleEvent(row.id)}>
          <Text dimColor>{id}</Text> <Text dimColor>{time}</Text> <Text color={color}>{fit(row.kind, 18)}</Text> <Text dimColor>{fit(row.actor === '' ? '—' : row.actor, 20)}</Text>
          {wide ? <Text dimColor> {fit(row.model === '' ? '—' : row.model, 14)}</Text> : ''} <Text>{cut(row.summary, summaryWidth)}</Text>
          {row.elapsed !== null && <Text dimColor>{elapsed}</Text>}
        </Button>
      )}
      {open && (
        <Box key={`event-detail-${row.id}`} flexDirection={wide ? 'row' : 'column'} gap={wide ? 2 : 0} paddingLeft={2} paddingBottom={1}>
          <Box flexDirection="column">
            {row.events.map(event => (
              <Code key={`payload-${event.id}`} source={JSON.stringify(shownPayload(event), null, 2)} language="json" />
            ))}
          </Box>
          <Box flexDirection="column">{row.events.map(event => provenance(ui, event, act))}</Box>
        </Box>
      )}
    </Box>
  )
}

function timelineSection(ui: Ui, view: View, d: Detail, act: Act, frame: Frame, band: Band, leading: number): RenderElement {
  const { Box, Button, Select, Text } = ui
  const heading = `${d.eventsOnItem} ${d.eventsOnItem === 1 ? 'event' : 'events'}${d.eventsDecayed > 0 ? `, ${d.eventsDecayed} ephemeral decayed` : ''}`
  if (d.eventsError !== null) {
    return (
      <Box key="timeline" flexDirection="column">
        {sectionHeader(ui, 'Timeline', '?', `${SECTION_KEY_PREFIX}timeline`)}
        {unread(ui, 'timeline-unread')}
      </Box>
    )
  }
  const order = view.timelineOrder
  const filter = (TIMELINE_FILTERS as readonly string[]).includes(view.timelineKind) ? view.timelineKind : 'all'
  const rows = timelineOf(d.events, filter, order)
  const range = windowOf(rows.length, frame.offset, frame.rows, leading, Math.max(10, frame.rows))
  const open = new Set(view.openEvents)
  const groups = dayGroups(rows)
  let index = 0
  return (
    <Box key="timeline" flexDirection="column">
      {sectionHeader(ui, 'Timeline', `${heading} · ${order === 'newest' ? 'newest first' : 'oldest first'}`, `${SECTION_KEY_PREFIX}timeline`)}
      <Box gap={2} flexWrap="wrap">
        <Select key="timeline-kind" label="Show" options={TIMELINE_FILTERS.map(kind => ({ label: kind, value: kind }))} value={filter} onSelect={value => act.setTimelineKind(value)} />
        <Button key="timeline-order" label={order === 'newest' ? 'Oldest first' : 'Newest first'} onPress={() => act.setTimelineOrder(order === 'newest' ? 'oldest' : 'newest')} />
      </Box>
      {rows.length === 0 && note(ui, 'timeline-none', filter === 'all' ? 'no events on this item' : `no ${filter} events on this item`, { dimColor: true })}
      {groups.map(group => (
        <Box key={`day-${group.day}-${group.rows[0]?.id ?? 0}`} flexDirection="column">
          <Text bold>
            {group.day} <Text dimColor>· {group.events} {group.events === 1 ? 'event' : 'events'}</Text>
          </Text>
          {group.rows.map(row => {
            const at = index
            index += 1
            if ((at < range.from || at >= range.to) && !open.has(row.id)) {
              return note(ui, `event-${row.id}`, `${`#${row.id}`.padStart(7)} ${cut(row.kind, 18)}`, { dimColor: true })
            }
            return timelineRow(ui, row, open.has(row.id), act, frame, band)
          })}
        </Box>
      ))}
      {rows.length > WINDOW_AFTER && note(ui, 'timeline-window', `${rows.length} rows; those near the window are drawn in full`, { dimColor: true })}
      {d.footer !== '' && (
        <Box marginTop={1}>
          <Text dimColor>{d.footer}</Text>
        </Box>
      )}
    </Box>
  )
}

/** A spec version's body and acceptance criteria as Markdown wrapped to the pane; one dim line when no body was recorded. */
function specBody(ui: Ui, key: string, spec: Spec, frame: Frame): RenderElement {
  const { Box, Markdown, Text } = ui
  const width = Math.max(20, frame.width - 2)
  return (
    <Box key={key} flexDirection="column">
      {spec.bodyRecorded ? (
        <Box key={`${key}-body`} width={width}>
          <Markdown key={`${key}-body-md`} text={spec.body} />
        </Box>
      ) : (
        note(ui, `${key}-body-missing`, 'body not recorded', { dimColor: true })
      )}
      {spec.acceptance !== '' && <Text bold>Acceptance</Text>}
      {spec.acceptance !== '' && (
        <Box key={`${key}-acceptance`} width={width}>
          <Markdown key={`${key}-acceptance-md`} text={spec.acceptance} />
        </Box>
      )}
    </Box>
  )
}

function specSection(ui: Ui, view: View, d: Detail, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Text } = ui
  if (d.eventsError !== null) {
    return (
      <Box key="spec-section" flexDirection="column">
        {sectionHeader(ui, 'Spec', '?', `${SECTION_KEY_PREFIX}spec`)}
        {unread(ui, 'spec-unread')}
      </Box>
    )
  }
  const all = specsOf(d.events)
  const spec = specOf(d.events)
  if (spec === null) {
    return (
      <Box key="spec-section" flexDirection="column">
        {sectionHeader(ui, 'Spec', '–', `${SECTION_KEY_PREFIX}spec`)}
        {note(ui, 'spec-none', 'no spec recorded', { dimColor: true })}
      </Box>
    )
  }
  const open = new Set(view.openSpecs)
  const earlier = all.slice(1)
  return (
    <Box key="spec-section" flexDirection="column">
      {sectionHeader(ui, 'Spec', String(all.length), `${SECTION_KEY_PREFIX}spec`)}
      <Box key="spec" flexDirection="column">
        <Text bold>{spec.title}</Text>
        {note(ui, 'spec-meta', specMeta(spec, all.length), { dimColor: true })}
        {specMoved(d.events) && note(ui, 'spec-moved', 'spec moved', { color: 'warning' })}
        {specBody(ui, 'spec-current', spec, frame)}
        {earlier.length > 0 && <Text dimColor>Earlier versions</Text>}
        {earlier.map(one => (
          <Box key={`spec-version-${one.eventId}`} flexDirection="column">
            <Button key={`spec-version-row-${one.eventId}`} plain onPress={() => act.toggleSpec(one.eventId)}>
              <Text dimColor>{open.has(one.eventId) ? '▾ ' : '▸ '}{specLine(one)}</Text>
            </Button>
            {open.has(one.eventId) && (
              <Box key={`spec-version-open-${one.eventId}`} flexDirection="column" paddingLeft={2}>
                <Text bold>{one.title}</Text>
                {specBody(ui, `spec-version-${one.eventId}-text`, one, frame)}
              </Box>
            )}
          </Box>
        ))}
      </Box>
    </Box>
  )
}

/**
 * The documents attached to the item (`doc.attached`), newest first, one row each: the title (or the role), the role,
 * the mime type, the size, the start of the sha256, when and by whom, and `credential override` in the warning colour
 * when the ledger attached it over a credential-shape hit. A payload the pane cannot read is a row that says so. Only
 * those fields are read: the document's bytes are never decoded or drawn.
 */
function documentsSection(ui: Ui, d: Detail): RenderElement {
  const { Box, Text } = ui
  if (d.eventsError !== null) {
    return (
      <Box key="documents" flexDirection="column">
        {sectionHeader(ui, 'Documents', '?', `${SECTION_KEY_PREFIX}documents`)}
        {unread(ui, 'documents-unread')}
      </Box>
    )
  }
  const docs = documentsOf(d.events)
  return (
    <Box key="documents" flexDirection="column">
      {sectionHeader(ui, 'Documents', docs.length === 0 ? '–' : String(docs.length), `${SECTION_KEY_PREFIX}documents`)}
      {docs.length === 0 && note(ui, 'documents-none', 'no documents attached', { dimColor: true })}
      {docs.map(one =>
        one.readable ? (
          <Box key={`document-${one.eventId}`} gap={1}>
            <Text>{documentLine(one)}</Text>
            {one.override && <Text color="warning">credential override</Text>}
            <Text dimColor>#{one.eventId}</Text>
          </Box>
        ) : (
          <Box key={`document-${one.eventId}`} gap={1}>
            <Text color="warning">{unreadableDocumentLine(one)}</Text>
            <Text dimColor>#{one.eventId}</Text>
          </Box>
        ),
      )}
    </Box>
  )
}

const CHECK_GLYPH: Record<TicketCheck['mark'], string> = { passed: '✓', failed: '✗', unchecked: '·' }
const CHECK_COLOR: Record<TicketCheck['mark'], string | undefined> = { passed: 'success', failed: 'error', unchecked: undefined }

/**
 * The /ticket skill's pass record: plan revisions (newest first; `current` only on the newest plan frame, which is
 * drawn first as unreadable when the pane cannot read it) with each criterion checked against the latest
 * review round of that revision, the goes, the review rounds, the tried records and the stop stamps. Absent when
 * the item carries no ticket frame or its events could not be read; a frame it cannot read is listed as unreadable.
 */
function ticketSection(ui: Ui, d: Detail): RenderElement | false {
  const { Box, Text } = ui
  if (d.eventsError !== null) return false
  const record = ticketRecordOf(d.events)
  if (record === null) return false
  // The newest plan frame, when the pane cannot read it: the current revision is unreadable, and no older plan is current.
  const currentUnreadable = record.unreadable.find(one => one.eventId === record.currentPlan)
  const line = (key: string, content: string, eventId: number, color?: string): RenderElement => (
    <Box key={key}>
      <Text color={color}>
        {content} <Text dimColor>#{eventId}</Text>
      </Text>
    </Box>
  )
  return (
    <Box key="ticket" flexDirection="column">
      {sectionHeader(ui, 'Ticket', String(ticketCount(record)), `${SECTION_KEY_PREFIX}ticket`)}
      {(record.plans.length > 0 || currentUnreadable !== undefined) && <Text bold>Plan revisions</Text>}
      {currentUnreadable !== undefined &&
        line(`ticket-plan-current-unreadable-${currentUnreadable.eventId}`, `current · ${currentUnreadable.frame} unreadable: ${currentUnreadable.reason}`, currentUnreadable.eventId, 'warning')}
      {record.plans.map(plan => (
        <Box key={`ticket-plan-${plan.eventId}`} flexDirection="column">
          {line(`ticket-plan-line-${plan.eventId}`, [`r${plan.revision}`, ...(plan.eventId === record.currentPlan ? ['current'] : []), dayOf(plan.recordedAt), `pass ${plan.pass}`].join(' · '), plan.eventId)}
          {plan.criteria.map((check, at) => (
            <Box key={`ticket-criterion-${plan.eventId}-${at}`}>
              <Text>
                {'  '}
                <Text color={CHECK_COLOR[check.mark]} dimColor={check.mark === 'unchecked'}>
                  {CHECK_GLYPH[check.mark]}
                </Text>{' '}
                {check.text}
                {check.round !== null && <Text dimColor> · round {check.round}</Text>}
              </Text>
            </Box>
          ))}
          {plan.steps.length > 0 && note(ui, `ticket-steps-${plan.eventId}`, `  steps: ${ticketStepsLine(plan.steps)}`, { dimColor: true })}
          {plan.steps
            .filter(step => step.skip !== '')
            .map(step => note(ui, `ticket-skip-${plan.eventId}-${step.name}`, `  ${step.name} skipped: ${step.skip}`, { dimColor: true }))}
          {plan.diffStatement !== '' && note(ui, `ticket-diff-${plan.eventId}`, `  diff: ${plan.diffStatement}`, { dimColor: true })}
          {plan.openQuestions.map((question, at) => note(ui, `ticket-question-${plan.eventId}-${at}`, `  open question: ${question}`, { dimColor: true }))}
        </Box>
      ))}
      {record.goes.length > 0 && <Text bold>Goes</Text>}
      {record.goes.map(go => line(`ticket-go-${go.eventId}`, ticketGoLine(go), go.eventId))}
      {record.rounds.length > 0 && <Text bold>Review rounds</Text>}
      {record.rounds.map(round => (
        <Box key={`ticket-round-${round.eventId}`} flexDirection="column">
          {line(`ticket-round-line-${round.eventId}`, ticketRoundLine(round), round.eventId, round.verdict === 'pass' ? 'success' : 'error')}
          {note(ui, `ticket-evidence-${round.eventId}`, `  evidence: ${round.evidence}`, { dimColor: true })}
          {round.findings.map((finding, at) => note(ui, `ticket-finding-${round.eventId}-${at}`, `    - ${finding}`, { dimColor: true }))}
        </Box>
      ))}
      {record.tried.length > 0 && <Text bold>Tried</Text>}
      {record.tried.map(one => (
        <Box key={`ticket-tried-${one.eventId}`} flexDirection="column">
          {line(`ticket-tried-line-${one.eventId}`, `[${one.phase}] ${one.what}`, one.eventId)}
          {one.outcome !== '' && note(ui, `ticket-outcome-${one.eventId}`, `  outcome: ${one.outcome}`, { dimColor: true })}
          {one.evidence !== '' && note(ui, `ticket-tried-evidence-${one.eventId}`, `  evidence: ${one.evidence}`, { dimColor: true })}
        </Box>
      ))}
      {record.stops.length > 0 && <Text bold>Stops</Text>}
      {record.stops.map(one => (
        <Box key={`ticket-stop-${one.eventId}`} flexDirection="column">
          {line(`ticket-stop-line-${one.eventId}`, `${one.close ? 'close' : 'stop'} [${one.phase}] ${one.point}`, one.eventId)}
          {one.skills.length > 0 && note(ui, `ticket-skills-${one.eventId}`, `  next skills: ${one.skills.join(', ')}`, { dimColor: true })}
          {one.refs.length > 0 && note(ui, `ticket-refs-${one.eventId}`, `  refs: ${one.refs.join(', ')}`, { dimColor: true })}
        </Box>
      ))}
      {record.unreadable.length > 0 && <Text bold>Unreadable</Text>}
      {record.unreadable.map(one => line(`ticket-unreadable-${one.eventId}`, `${one.frame} unreadable: ${one.reason}`, one.eventId, 'warning'))}
    </Box>
  )
}

/** Reviews, tried and plain notes, as the item screen drew them before the timeline; the timeline's rows carry one line each. */
function recordSections(ui: Ui, d: Detail): RenderElement | false {
  const { Box, Link, Text } = ui
  if (d.eventsError !== null) return false
  const reviews = reviewsOf(d.events)
  const tried = triedOf(d.events)
  const notes = notesOf(d.events)
  if (reviews.length + tried.length + notes.length === 0) return false
  return (
    <Box key="event-sections" flexDirection="column">
      {reviews.length > 0 && sectionHeader(ui, 'Reviews', String(reviews.length))}
      {reviews.map(one => (
        <Box key={`review-${one.eventId}`} flexDirection="column">
          <Box gap={1}>
            <Text dimColor>·</Text>
            <Text color={/changes|fail|bug|block/i.test(one.verdict) ? 'error' : 'success'}>
              {one.round === null ? '' : `r${one.round} `}
              {one.verdict}
            </Text>
            {one.head !== '' && <Text dimColor>on {one.head.slice(0, 8)}</Text>}
            {one.pr !== '' && <Text>{one.pr}</Text>}
            {one.reviewer !== '' && <Text dimColor>by {one.reviewer}</Text>}
            {one.evidence !== '' && <Text dimColor>{one.evidence}</Text>}
            <Text dimColor>#{one.eventId}</Text>
          </Box>
          {one.findings.map((finding, index) => (
            <Text key={`finding-${one.eventId}-${index}`} dimColor>
              {'    '}- {finding}
            </Text>
          ))}
        </Box>
      ))}

      {tried.length > 0 && sectionHeader(ui, 'Tried', String(tried.length))}
      {tried.map(one => (
        <Box key={`tried-${one.eventId}`} flexDirection="column">
          <Box gap={1}>
            <Text dimColor>·</Text>
            <Text>{one.what}</Text>
            {one.phase !== '' && <Text dimColor>{one.phase}</Text>}
            <Text dimColor>#{one.eventId}</Text>
          </Box>
          {one.outcome !== '' && <Text dimColor>  outcome: {one.outcome}</Text>}
          {one.evidence !== '' && <Text dimColor>  evidence: {one.evidence}</Text>}
        </Box>
      ))}

      {notes.length > 0 && sectionHeader(ui, 'Notes', String(notes.length))}
      {notes.map(one => (
        <Box key={`note-${one.eventId}`} gap={1}>
          <Text dimColor>·</Text>
          {one.href !== null ? <Link href={one.href} label={one.text} /> : <Text>{one.text}</Text>}
          <Text dimColor>#{one.eventId}</Text>
        </Box>
      ))}
    </Box>
  )
}

/** The strip under the tab row: one Button per section the item has, with its hotkey and count. */
function strip(ui: Ui, d: Detail, act: Act): RenderElement {
  const { Box, Button } = ui
  return (
    <Box key="strip" gap={1} flexWrap="wrap">
      {stripOf(d.eventsError === null ? d.events : null).map(entry => (
        <Button
          key={`strip-${entry.section}`}
          label={entry.count === '' ? entry.label : `${entry.label} ${entry.count}`}
          hotkey={entry.hotkey}
          onPress={() => act.jump(`${SECTION_KEY_PREFIX}${entry.section}`)}
        />
      ))}
    </Box>
  )
}

function itemHeader(ui: Ui, d: Detail, band: Band, now: number): RenderElement {
  const { Box, Text } = ui
  // A ledger before 0.7.0 still calls an ended claim claimed; that claim's lease, from the item's own events, says otherwise.
  const hasEnded = d.eventsError === null && leaseWords(leaseEndOf(d, now), now)?.ended === true
  const status = hasEnded ? 'open' : d.status
  const fields = [
    <Text key="id" bold>
      {d.id}
    </Text>,
    <Text key="status" color={statusColor(status)}>
      {statusGlyph(status)} {status}
    </Text>,
    <Text key="type" dimColor>
      {d.type}
    </Text>,
    d.owner !== null ? (
      <Text key="owner" dimColor>
        owner {d.owner}
      </Text>
    ) : null,
    d.revision !== null ? (
      <Text key="revision" dimColor>
        revision {d.revision.id}
      </Text>
    ) : null,
  ]
  return band === 'narrow' ? (
    <Box key="header" flexDirection="column" marginTop={1}>
      {fields}
    </Box>
  ) : (
    <Box key="header" gap={1} marginTop={1} flexWrap="wrap">
      {fields}
    </Box>
  )
}

/** Opens the detail drawn dim, with the age of the read it shows, when the ledger refused the latest one. */
function dimmed(ui: Ui): Ui {
  return { ...ui, Text: props => ui.Text({ ...props, dimColor: true }) }
}

function item(ui: Ui, view: View, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Text } = ui
  const d: Detail | null = view.item
  const id = view.itemId ?? ''
  const band = bandOf(frame.width)
  const stale = view.itemError !== null && d !== null
  const body = stale ? dimmed(ui) : ui
  const nav: Nav = { screen: view.screen, itemId: view.itemId, history: view.history, siblings: view.siblings }
  const prev = navStep(nav, -1)
  const next = navStep(nav, 1)
  const links = d !== null && d.eventsError === null ? linksOf(d.events) : []
  const open = firstOpenable(links)
  const origin = d !== null && d.eventsError === null ? headerLine({ ...headerOf(d.events, recordedStatus(d)), leaseEnds: leaseEndOf(d, frame.now) }) : ''
  let leading = 0
  if (d !== null) {
    leading = 14 + childrenOf(d.id, view.items).length + 6 * d.questions.length + d.blockers.length + (d.eventsError === null ? electionsOf(d.events).length * 4 + recordsOf(d.events).length * 5 + links.length + 6 : 0)
  }
  return (
    <Box flexDirection="column">
      <Box gap={1} marginTop={1} flexWrap="wrap">
        <Button key="back" label="Back" hotkey="x" onPress={() => act.back()} />
        <Button key="copy" label="Copy id" hotkey="c" onPress={() => act.copy(id)} />
        {prev !== null && <Button key="prev-item" label="Prev" hotkey="a" onPress={() => act.step(-1)} />}
        {next !== null && <Button key="next-item" label="Next" hotkey="f" onPress={() => act.step(1)} />}
        {view.history.length > 0 && <Button key="history" label="Last item" hotkey="b" onPress={() => act.historyBack()} />}
        {open !== null && <Button key="open-link" label={`Copy ${open.label}`} hotkey="o" onPress={() => act.copy(open.text)} />}
        {view.itemLoading && <Text dimColor>reading {id}…</Text>}
      </Box>
      {view.itemError !== null && <Text color="error">{view.itemError}</Text>}
      {stale && view.itemReadAt !== null && note(ui, 'stale', `showing the read from ${ageOf(view.itemReadAt, frame.now)} ago`, { dimColor: true })}
      {d !== null && strip(ui, d, act)}
      {d !== null && (
        <Box flexDirection="column">
          {itemHeader(body, d, band, frame.now)}
          <body.Text>{d.title}</body.Text>
          {origin !== '' && <body.Text dimColor>{origin}</body.Text>}
          {nowSection(body, view, d, act, frame, band)}
          {d.eventsError !== null && eventsFailed(body, d)}
          {childrenSection(body, view, d, act, frame, band)}
          {decisionsSection(body, d)}
          {linksSection(body, view, d, act, frame, band)}
          {timelineSection(body, view, d, act, frame, band, leading)}
          {specSection(body, view, d, act, frame)}
          {documentsSection(body, d)}
          {ticketSection(body, d)}
          {recordSections(body, d)}
        </Box>
      )}
    </Box>
  )
}

function decisions(ui: Ui, view: View, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Select, Text } = ui
  const list = filterDecisions(view.decisions, view.standingFilter)
  const size = Math.max(5, Math.floor((frame.rows - 6) / 1))
  const pages = pageCount(list.length, size)
  const page = Math.min(view.page, pages - 1)
  const shown = pageOf(list, page, size)
  const idWidth = idWidthOf(shown.map(one => one.itemId))
  // A narrow pane gives the effect its own line under the row's stamps.
  const narrow = frame.width < 2 + 11 + 7 + 11 + idWidth + 1 + 24
  const effectWidth = narrow ? Math.max(10, frame.width - 3) : frame.width - (2 + 11 + 7 + 11 + idWidth + 1) - 1
  return (
    <Box flexDirection="column">
      <Box gap={2} marginTop={1} flexWrap="wrap">
        <Select
          key="standing"
          label="Standing"
          options={STANDING_FILTERS.map(standing => ({ label: standing, value: standing }))}
          value={view.standingFilter}
          onSelect={value => act.setStanding(value)}
        />
        <Text dimColor>
          {thousands(list.length)} {list.length === 1 ? 'decision' : 'decisions'}
          {pages > 1 ? ` · page ${page + 1} of ${pages}` : ''}
        </Text>
        {pages > 1 && <Button key="next" label="Next" hotkey="j" onPress={() => act.page(1)} />}
        {pages > 1 && <Button key="prev" label="Prev" hotkey="k" onPress={() => act.page(-1)} />}
      </Box>
      {list.length === 0 && <Text dimColor>{emptyText(view, 'decisions', 'the decision records', 'No decision records yet.')}</Text>}
      {shown.map(one => decisionRow(ui, one, view, act, frame, idWidth, effectWidth, narrow, list.map(each => each.itemId)))}
    </Box>
  )
}

function decisionRow(ui: Ui, one: Decision, view: View, act: Act, frame: Frame, idWidth: number, effectWidth: number, narrow: boolean, siblings: readonly string[]): RenderElement {
  const { Box, Button, Text } = ui
  const isOpen = view.expanded === one.eventId
  const tags = one.tags.map(tag => `${tag.type}:${tag.id}`).join(' ')
  return (
    <Box key={`decision-${one.eventId}`} flexDirection="column">
      <Button key={`decision-row-${one.eventId}`} plain onPress={() => act.toggle(one.eventId)}>
        <Text color={standingColor(one.standing)}>{standingGlyph(one.standing)}</Text> <Text dimColor>{fit(one.standing, 10)}</Text> <Text dimColor>{fit(dayOf(one.recordedAt), 6)}</Text>{' '}
        {fit(one.who, 10)} <Text dimColor>{fit(one.itemId, idWidth)}</Text>
        {narrow ? '' : ` ${cut(one.effect, effectWidth)}`}
      </Button>
      {narrow && !isOpen && <Text>{'  '}{cut(one.effect, effectWidth)}</Text>}
      {isOpen && (
        <Box flexDirection="column" paddingLeft={2} paddingBottom={1}>
          <Text>{one.effect}</Text>
          <Box gap={1}>
            <Text dimColor>words:</Text>
            <Text italic>{one.verbatim}</Text>
          </Box>
          <Text dimColor>
            {one.who} ({one.whoKind}) · {whenOf(one.recordedAt)}
            {one.phase !== null ? ` · phase ${one.phase}` : ''}
            {tags !== '' ? ` · ${tags}` : ''}
            {one.supersededBy !== null ? ` · superseded by #${one.supersededBy}` : ''}
          </Text>
          {one.result !== null && <Text dimColor>result: {one.result}</Text>}
          {one.evidence !== null && <Text dimColor>evidence: {one.evidence}</Text>}
          <Box>
            <Button key={`decision-open-${one.eventId}`} label={`Open ${one.itemId}`} onPress={() => act.openItem(one.itemId, siblings)} />
          </Box>
        </Box>
      )}
    </Box>
  )
}

function search(ui: Ui, view: View, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Input, Text } = ui
  const hits = view.hits
  const idWidth = idWidthOf(hits.map(hit => hit.itemId ?? ''))
  const titleWidth = Math.max(16, frame.width - (9 + 1 + 6 + 1 + idWidth + 1) - 1)
  const hitIds = hits.flatMap(hit => (hit.itemId === null ? [] : [hit.itemId]))
  return (
    <Box flexDirection="column">
      <Box marginTop={1}>
        <Input
          key="query"
          label="Search"
          placeholder="words, ranked by the ledger's own index"
          value={view.query}
          autoFocus
          onSubmit={value => act.search(value)}
        />
      </Box>
      {view.searched !== null && (
        <Text dimColor>
          {hits.length} {hits.length === 1 ? 'result' : 'results'} for "{view.searched}"
        </Text>
      )}
      {hits.map(hit => (
        <Box key={`hit-${hit.id}`} flexDirection="column">
          {hit.itemId !== null ? (
            <Button key={`hit-open-${hit.id}`} plain onPress={() => act.openItem(hit.itemId ?? '', hitIds)}>
              <Text dimColor>{fit(hit.docType, 9)}</Text> <Text dimColor>{fit(dayOf(hit.date), 6)}</Text> {fit(hit.itemId, idWidth)} {cut(hit.title, titleWidth)}
            </Button>
          ) : (
            <Box gap={1}>
              <Text dimColor>{fit(hit.docType, 9)}</Text>
              <Text dimColor>{fit(dayOf(hit.date), 6)}</Text>
              <Text dimColor>{fit('', idWidth)}</Text>
              <Text>{cut(hit.title, titleWidth)}</Text>
            </Box>
          )}
          {hit.snippet !== '' && hit.snippet !== hit.title && <Text dimColor>{'  '}{cut(hit.snippet, frame.width - 4)}</Text>}
        </Box>
      ))}
    </Box>
  )
}
