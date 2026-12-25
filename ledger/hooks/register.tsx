import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ListVerb, Refusal, View } from '../types'
import { bandText } from './asks'
import { drawAsksBand } from './band'
import {
  ASK_LIMIT,
  LIST_VERBS,
  LedgerError,
  cliFrom,
  dataOf,
  isMissingDatabase,
  isMissingQuestions,
  listData,
  parseActors,
  parseAsks,
  parseCard,
  parseDecisions,
  parseDoctor,
  parseEvents,
  parseHits,
  parseItems,
  parseVerify,
  sourceOf,
} from './cli'
import type { Cli, Ran, Verb } from './cli'
import { exec, message } from './exec'
import { NO_ASKS, leaveItem, navBack, navOpen, navStep, parseCommandArgs, scrollArgs, unnamed, viewOf, withRows, withoutAnswers } from './model'
import { draw } from './screens'
import type { Act, Ui } from './screens'
import { releaseAsks, shownAsks, startAsks, watchOf } from './watch'

const PANE = 'ledger'
const ROW_LIMIT = '5000'
const SEARCH_LIMIT = '50'

const EMPTY: View = {
  screen: 'home',
  isOpen: false,
  loading: false,
  error: null,
  loadedAt: null,
  refused: [],
  readAt: {},
  source: null,
  isSameRefresh: false,
  doctor: null,
  items: [],
  ready: [],
  decisions: [],
  asks: NO_ASKS,
  typeFilter: 'all',
  statusFilter: 'all',
  standingFilter: 'all',
  page: 0,
  itemId: null,
  item: null,
  itemLoading: false,
  itemError: null,
  itemReadAt: null,
  siblings: [],
  history: [],
  timelineOrder: 'newest',
  timelineKind: 'all',
  openEvents: [],
  openSpecs: [],
  expanded: null,
  query: '',
  hits: [],
  searched: null,
  verify: null,
  verifying: false,
}

// Change the tag when View's fields change: it declines what an earlier version stored.
const view = atom({ plugin: 'ledger', key: 'view' } as const, EMPTY, { shape: 'view-7' })

// Each load takes a number; a result from an older load than the latest is dropped.
let loads = 0
let itemLoads = 0
let searches = 0
let namings = 0

/**
 * The first step of what the person did, or of a refresh: from here on the view is this ledger's, with nothing of another
 * left in it. Whatever goes on after an await uses `land`: the options may have changed meanwhile, and a second `change`
 * would turn the view back to the ledger the person has left.
 */
async function change($: EngineInterface, cli: Cli, to: (current: View) => View): Promise<void> {
  await update($, view, current => to(viewOf(current, sourceOf(cli))))
}

/**
 * Puts an answer or a further step into the view, unless the view has gone over to another ledger meanwhile. A changed
 * option reloads this module, so the counters above cannot tell: only the source kept in the view does. False when dropped.
 */
async function land($: EngineInterface, cli: Cli, to: (current: View) => View): Promise<boolean> {
  let isLanded = false
  await update($, view, current => {
    isLanded = current.source === sourceOf(cli)
    return isLanded ? to(current) : current
  })
  return isLanded
}

/** Whether a load is itself what the person did (`first`), or goes on from an earlier step (`next`). */
type Step = 'first' | 'next'

/** Begins a load with `change` or `land`, as its step says. False when the view is another ledger's: then nothing is read. */
async function begin($: EngineInterface, cli: Cli, step: Step, to: (current: View) => View): Promise<boolean> {
  if (step === 'next') return land($, cli, to)
  await change($, cli, to)
  return true
}

function nowIso(): string {
  return new Date().toISOString()
}

/** Runs one read verb and returns the envelope's data (`null` when it found nothing). */
async function run($: EngineInterface, cli: Cli, verb: Verb, args: readonly string[] = []): Promise<unknown> {
  return dataOf(verb, await exec($, cli, verb, args))
}

function reason(error: unknown): string {
  if (isMissingDatabase(error)) return `no database: ${message(error)}`
  if (error instanceof LedgerError) return `ledger ${error.verb} refused: ${error.message}`
  return message(error)
}

type Answer<T> = { ok: true; value: T } | { ok: false; error: unknown }

/** One list read on its own: what it answered, or why it did not. It never throws, so no read takes another down. */
async function attempt<T>($: EngineInterface, cli: Cli, verb: ListVerb, args: readonly string[], parse: (data: unknown) => T): Promise<Answer<T>> {
  try {
    return { ok: true, value: parse(listData(verb, await exec($, cli, verb, args))) }
  } catch (error) {
    return { ok: false, error }
  }
}

/**
 * Re-reads everything the Home, Needs you, Items and Decisions screens draw from. Each read stands alone: one that is
 * refused keeps what it read last from this ledger and is named in the notice, and the others are drawn as they answered.
 * The quick start is only for a database none of the four could read and at least one says is not there; nothing read
 * before is kept then, the open item included, since the next database at that path is another one.
 */
async function loadAll($: EngineInterface, cli: Cli, step: Step = 'first'): Promise<void> {
  loads += 1
  const load = loads
  if (!(await begin($, cli, step, current => ({ ...current, loading: true, error: null })))) return
  const [doctor, items, ready, decisions, questions] = await Promise.all([
    attempt($, cli, 'doctor', [], parseDoctor),
    attempt($, cli, 'query', ['--limit', ROW_LIMIT], parseItems),
    attempt($, cli, 'ready', ['--limit', ROW_LIMIT], data => parseItems(data).map(one => one.id)),
    attempt($, cli, 'decisions', ['--limit', ROW_LIMIT], parseDecisions),
    attempt($, cli, 'questions', ['--limit', String(ASK_LIMIT)], parseAsks),
  ])
  if (load !== loads) return
  const answers: Record<ListVerb, Answer<unknown>> = { doctor, query: items, ready, decisions, questions }
  // An older ledger does not know the verb: Needs you says so in the asks' place, and no other screen misses anything.
  const isOlder = !questions.ok && isMissingQuestions(questions.error)
  const at = nowIso()
  const readAt: Partial<Record<ListVerb, string>> = {}
  const refused: Refusal[] = []
  let failed = 0
  let missing: unknown = null
  for (const verb of LIST_VERBS) {
    const answer = answers[verb]
    if (answer.ok) {
      readAt[verb] = at
      continue
    }
    failed += 1
    if (verb !== 'questions' || !isOlder) refused.push({ verb, reason: message(answer.error) })
    if (isMissingDatabase(answer.error)) missing = answer.error
  }
  if (failed === LIST_VERBS.length && missing !== null) {
    // An item, a search or a name still being read was read from the database that is gone.
    itemLoads += 1
    searches += 1
    namings += 1
    await land($, cli, current => ({ ...leaveItem(withoutAnswers(current)), error: reason(missing) }))
    return
  }
  await land($, cli, current => ({
    ...current,
    loading: false,
    loadedAt: failed === LIST_VERBS.length ? current.loadedAt : at,
    refused,
    readAt: { ...current.readAt, ...readAt },
    isSameRefresh: doctor.ok || items.ok ? doctor.ok && items.ok : current.isSameRefresh,
    doctor: doctor.ok ? doctor.value : current.doctor,
    items: items.ok ? items.value : current.items,
    ready: ready.ok ? ready.value : current.ready,
    decisions: decisions.ok ? decisions.value : current.decisions,
    asks: questions.ok ? withRows(current.asks, questions.value.rows, questions.value.isCut) : isOlder ? { ...NO_ASKS, hasVerb: false } : { ...current.asks, hasVerb: true },
  }))
  await nameAskers($, cli)
}

/**
 * Asks who recorded the asks not named yet, by their event ids alone, and only while Needs you is open. The ledger
 * refuses them all for one id it does not know; then the rows stand without a name, and the next load asks again.
 */
async function nameAskers($: EngineInterface, cli: Cli): Promise<void> {
  const current = viewOf(await read($, view), sourceOf(cli))
  const ids = unnamed(current.asks)
  if (!current.isOpen || current.screen !== 'needs' || ids.length === 0) return
  namings += 1
  const naming = namings
  let names: Record<string, string>
  try {
    names = parseActors(await run($, cli, 'events', ids.flatMap(id => ['--id', String(id)])), ids)
  } catch {
    return
  }
  if (naming !== namings) return
  await land($, cli, now => ({ ...now, asks: { ...now.asks, names: { ...now.asks.names, ...names } } }))
}

/** Reads one item's card and its log; `false` when the ledger has no such item. An answer nobody waits for any more is `true`. */
async function loadItem($: EngineInterface, cli: Cli, id: string, step: Step): Promise<boolean> {
  itemLoads += 1
  const load = itemLoads
  const isBegun = await begin($, cli, step, (current): View => ({
    ...current,
    screen: 'item',
    itemId: id,
    item: current.itemId === id ? current.item : null,
    itemReadAt: current.itemId === id ? current.itemReadAt : null,
    openEvents: current.itemId === id ? current.openEvents : [],
    openSpecs: current.itemId === id ? current.openSpecs : [],
    itemLoading: true,
    itemError: null,
  }))
  if (!isBegun) return true
  try {
    // A failed or malformed log must not take the card's own sections down with it, nor pass for an empty log.
    const [card, log] = await Promise.all([
      run($, cli, 'card', ['--', id]),
      run($, cli, 'export-item', ['--', id]).then(
        data => ({ data }),
        (error: unknown) => ({ error: reason(error) }),
      ),
    ])
    if (load !== itemLoads) return true
    const detail = parseCard(card)
    const events = 'error' in log ? { events: [], onItem: 0, decayed: 0, error: log.error } : parseEvents(log.data)
    await land($, cli, current => ({
      ...current,
      itemLoading: false,
      itemReadAt: nowIso(),
      item: {
        ...detail,
        id: detail.id === '' ? id : detail.id,
        events: events.events,
        eventsError: events.error,
        eventsOnItem: events.onItem,
        eventsDecayed: events.decayed,
      },
    }))
    return true
  } catch (error) {
    if (load !== itemLoads) return true
    const missing = error instanceof LedgerError && (error.code === 'not_found' || /not found|no such|no item|unknown item/i.test(error.message))
    const isLanded = await land($, cli, current => ({ ...current, itemLoading: false, itemError: `could not read ${id}: ${reason(error)}` }))
    return !(isLanded && missing)
  }
}

async function runSearch($: EngineInterface, cli: Cli, words: string, step: Step = 'first'): Promise<void> {
  searches += 1
  const search = searches
  const trimmed = words.trim()
  const isBegun = await begin($, cli, step, (current): View => ({ ...current, screen: 'search', query: trimmed, searched: trimmed === '' ? null : current.searched, loading: trimmed !== '' }))
  if (!isBegun) return
  if (trimmed === '') {
    await land($, cli, current => ({ ...current, hits: [], loading: false }))
    return
  }
  try {
    const data = await run($, cli, 'search', ['--limit', SEARCH_LIMIT, '--', ...trimmed.split(/\s+/)])
    if (search !== searches) return
    await land($, cli, current => ({ ...current, loading: false, hits: parseHits(data), searched: trimmed, error: null }))
  } catch (error) {
    if (search !== searches) return
    const why = reason(error)
    // This error draws the quick start too, so what was read before goes here as it does in loadAll.
    await land($, cli, current => ({ ...(isMissingDatabase(error) ? withoutAnswers(current) : current), loading: false, hits: [], searched: trimmed, error: why }))
  }
}

async function runVerify($: EngineInterface, cli: Cli): Promise<void> {
  await change($, cli, current => ({ ...current, verifying: true }))
  let ran: Ran
  try {
    ran = await exec($, cli, 'verify', [])
  } catch (error) {
    const why = message(error)
    await land($, cli, current => ({ ...current, verifying: false, verify: { ok: false, events: 0, message: why, at: nowIso() } }))
    return
  }
  const verified = parseVerify(ran, nowIso())
  await land($, cli, current => ({ ...current, verifying: false, verify: verified }))
}

function actions($: EngineInterface, cli: Cli): Act {
  const seen = async (): Promise<View> => viewOf(await read($, view), sourceOf(cli))
  return {
    go: screen =>
      void (async () => {
        await change($, cli, current => ({ ...current, screen, page: screen === current.screen ? current.page : 0 }))
        await nameAskers($, cli)
      })(),
    refresh: () => {
      void loadAll($, cli)
      void seen().then(current => {
        if (current.screen === 'item' && current.itemId !== null) void loadItem($, cli, current.itemId, 'next')
        if (current.screen === 'search' && current.query !== '') void runSearch($, cli, current.query, 'next')
      })
    },
    openItem: (id, siblings) =>
      void (async () => {
        await change($, cli, (current): View => {
          const next = navOpen({ screen: current.screen, itemId: current.itemId, history: current.history, siblings: current.siblings }, id, siblings ?? null)
          return { ...current, history: next.history, siblings: next.siblings }
        })
        await loadItem($, cli, id, 'next')
      })(),
    step: delta =>
      void seen().then(current => {
        const target = navStep({ screen: current.screen, itemId: current.itemId, history: current.history, siblings: current.siblings }, delta)
        if (target !== null) void loadItem($, cli, target, 'next')
      }),
    historyBack: () =>
      void seen().then(async current => {
        const back = navBack({ screen: current.screen, itemId: current.itemId, history: current.history, siblings: current.siblings })
        if (back === null) return
        if (await land($, cli, (now): View => ({ ...now, history: back.history }))) await loadItem($, cli, back.id, 'next')
      }),
    jump: async key => {
      const moved = await $.ui.scroll(scrollArgs(PANE, key))
      if (moved.deny !== undefined) $.ui.toast(`Could not scroll: ${moved.deny}`)
    },
    setTimelineOrder: order => void change($, cli, current => ({ ...current, timelineOrder: order })),
    setTimelineKind: kind => void change($, cli, current => ({ ...current, timelineKind: kind })),
    toggleEvent: eventId =>
      void change($, cli, (current): View => ({
        ...current,
        openEvents: current.openEvents.includes(eventId) ? current.openEvents.filter(one => one !== eventId) : [...current.openEvents, eventId],
      })),
    toggleSpec: eventId =>
      void change($, cli, (current): View => ({
        ...current,
        openSpecs: current.openSpecs.includes(eventId) ? current.openSpecs.filter(one => one !== eventId) : [...current.openSpecs, eventId],
      })),
    back: () => void change($, cli, (current): View => ({ ...current, screen: 'items' })),
    listWith: (type, status) => void change($, cli, (current): View => ({ ...current, screen: 'items', typeFilter: type, statusFilter: status, page: 0 })),
    setType: type => void change($, cli, current => ({ ...current, typeFilter: type, page: 0 })),
    setStatus: status => void change($, cli, current => ({ ...current, statusFilter: status, page: 0 })),
    setStanding: standing => void change($, cli, current => ({ ...current, standingFilter: standing, page: 0, expanded: null })),
    page: delta => void change($, cli, current => ({ ...current, page: Math.max(0, current.page + delta) })),
    search: words => void runSearch($, cli, words),
    verify: () => void runVerify($, cli),
    toggle: eventId => void change($, cli, current => ({ ...current, expanded: current.expanded === eventId ? null : eventId })),
    copy: text => {
      if (text === '') return
      void $.ui.copy({ text }).then(copied => {
        $.ui.toast(copied.isCopied ? `Copied ${text}` : `Could not copy: ${copied.reason}`)
      })
    },
  }
}

/** Opens the pane on Needs you, as `/ledger needs` does. */
async function openNeeds($: EngineInterface, cli: Cli): Promise<void> {
  const opened = await $.ui.open({ id: PANE, title: 'Ledger', focus: true })
  await change($, cli, (current): View => ({ ...current, isOpen: true, screen: 'needs', page: 0 }))
  if (!opened.isPlaced) $.ui.toast(`Ledger pane is waiting: ${opened.reason}`)
  await loadAll($, cli, 'next')
}

export const register: Register = (on, options) => {
  const cli = cliFrom(options)
  const watch = watchOf(cli, options.band !== false)
  const refreshMs = Math.max(0, Number(options.refreshSeconds ?? 60)) * 1000

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'ledger',
      description: 'Show the ledger in a pane: what needs you, every item, claims by seat, the decisions, one item, or a search',
      argumentHint: '[needs|items|seats|decisions|search|ready|blocked|ITEM-ID|words to search]',
    })
    if (refreshMs > 0) {
      $.clock.every(refreshMs, async () => {
        const current = viewOf(await read($, view), sourceOf(cli))
        // A re-read would redraw the search field under the person's typing.
        if (!current.isOpen || current.loading || current.screen === 'search') return
        await loadAll($, cli, 'next')
      })
    }
    // A changed option reloads the module over the view it kept: a pane left open on another ledger reads this one now.
    const kept = await read($, view)
    if (kept.isOpen && kept.source !== sourceOf(cli)) void loadAll($, cli)
    void startAsks($, watch).catch(() => undefined)
    return started
  })

  on('session.end', ($, e, next) => {
    // Not awaited: the store may be locked, and the claim ends by itself a minute after it was taken.
    void releaseAsks($)
    return next(e)
  })

  on('command.run', { command: 'ledger' }, async ($, e) => {
    const asked = parseCommandArgs(e.args)
    const opened = await $.ui.open({ id: PANE, title: 'Ledger', focus: true })
    await change($, cli, current => ({ ...current, isOpen: true }))
    void loadAll($, cli, 'next')
    if ('id' in asked) {
      await land($, cli, (current): View => ({ ...current, history: [], siblings: [] }))
      void loadItem($, cli, asked.id, 'next').then(found => {
        // One word that names no item is a search for it.
        if (!found) void runSearch($, cli, asked.id, 'next')
      })
    } else if ('query' in asked) {
      void runSearch($, cli, asked.query, 'next')
    } else if ('status' in asked) {
      await land($, cli, (current): View => ({ ...current, screen: 'items', typeFilter: 'all', statusFilter: asked.status, page: 0 }))
    } else {
      await land($, cli, current => ({ ...current, screen: asked.screen, page: asked.screen === current.screen ? current.page : 0 }))
    }
    return { text: opened.isPlaced ? 'Ledger pane opened.' : `Ledger pane is waiting: ${opened.reason}` }
  })

  on('ui.close', { id: PANE }, async ($, e, next) => {
    await update($, view, current => ({ ...current, isOpen: false }))
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const open = await shownAsks($, watch)
    const text = open === null ? null : bandText(open.reading, await $.clock.now())
    if (open === null || text === null) return next(e)
    return drawAsksBand($.ui.resolve(e), await next(e), text, { open: () => void openNeeds($, cli), hide: () => void open.hide() })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui: Ui = $.ui.resolve(e)
    const current = viewOf(await read($, view), sourceOf(cli))
    return draw(ui, current, actions($, cli), {
      width: e.props.bodyColumns,
      rows: e.props.scroll.bodyRows,
      offset: e.props.scroll.offset,
      now: Date.now(),
      cli,
    })
  })
}
