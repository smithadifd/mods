import type { Elements, RenderElement } from 'claude-code'

import type { Trail, TrailListed, TrailLoaded, TrailPane, TrailTouch } from '../types'
import { ago, areasOf, bar, cut, cutStart, nameOf, plural, segmentOf, tokens } from './model'
import type { Area } from './model'

/** The elements the pane draws with; the same names on every surface. */
type Ui = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>

/** What a press does; the hooks module implements it. */
export type Act = { refresh: () => Promise<unknown>; toggle: (key: string) => Promise<unknown> }

/** `isPathDrawn` is the engine's word for this one drawing; without it a file is drawn by its name alone. */
export type Frame = { width: number; isGlance: boolean; isPathDrawn: boolean; now: number }

/** From this width the trail and what is loaded stand side by side. */
const TWO_COLUMNS = 130
const GAP = 3
const NARROWEST = 36
const NAME = 28
const FILES_SHOWN = 8
const EARLIER_SHOWN = 3
const ROWS_SHOWN = 8

/** Whether a drawing of these would hold a path. */
export function hasPaths(trail: Trail, pane: TrailPane): boolean {
  return trail.files.length > 0 || trail.earlier.length > 0 || (pane.loaded !== null && pane.loaded.memory.length > 0)
}

type Column = { ui: Ui; pane: TrailPane; act: Act; width: number }

export function draw(ui: Ui, trail: Trail, pane: TrailPane, act: Act, frame: Frame): RenderElement {
  const { Box, Text } = ui
  if (frame.isGlance) return <Text wrap="truncate-end">{segmentOf(trail) || 'No files touched yet.'}</Text>
  const isWide = frame.width >= TWO_COLUMNS
  const width = Math.max(NARROWEST, isWide ? Math.floor((frame.width - GAP) / 2) : frame.width)
  const column: Column = { ui, pane, act, width }
  const isNamesOnly = !frame.isPathDrawn
  return (
    <Box flexDirection="column">
      {top(ui, trail, pane, act, frame)}
      {isNamesOnly && hasPaths(trail, pane) && (
        <Text dimColor wrap="wrap">
          Files are drawn by name only: the engine has not said that this drawing stays on this machine.
        </Text>
      )}
      <Box flexDirection={isWide ? 'row' : 'column'} columnGap={isWide ? GAP : 0}>
        <Box flexDirection="column" width={isWide ? width : undefined}>
          {been(column, trail, isNamesOnly)}
          {gaps(column, trail)}
          {earlier(column, trail, isNamesOnly)}
          {pane.loaded !== null && drops(column, trail, pane.loaded)}
        </Box>
        <Box flexDirection="column" width={isWide ? width : undefined}>
          {loaded(column, isNamesOnly)}
        </Box>
      </Box>
    </Box>
  )
}

function top(ui: Ui, trail: Trail, pane: TrailPane, act: Act, frame: Frame): RenderElement {
  const { Box, Button, Text } = ui
  return (
    <Box gap={1}>
      <Button key="refresh" label="Refresh" hotkey="r" onPress={() => act.refresh()} />
      <Text dimColor>{pane.isReading ? 'reading…' : trail.readAt === null ? 'not read yet' : `read ${ago(trail.readAt, frame.now)}`}</Text>
    </Box>
  )
}

function heading(ui: Ui, title: string, note: string): RenderElement {
  const { Box, Text } = ui
  return (
    <Box columnGap={2} marginTop={1} flexWrap="wrap">
      <Text bold>{title}</Text>
      {note !== '' && <Text dimColor>{note}</Text>}
    </Box>
  )
}

/** Rows whose columns line up: on one monospaced grid, sliding sideways together where the surface can. */
function table(ui: Ui, rows: readonly (RenderElement | false)[]): RenderElement {
  const { Box } = ui
  return (
    <Box mono overflowX="scroll" flexDirection="column">
      {rows}
    </Box>
  )
}

/** The Button that shows the rest of a list, or folds it again; none when the list is short. */
function rest(column: Column, key: string, count: number, shown: number, word: string): RenderElement | false {
  const { Box, Button } = column.ui
  if (count <= shown) return false
  return (
    <Box>
      <Button key={`more-${key}`} plain dimColor label={column.pane.open.includes(key) ? '  show fewer' : `  show ${plural(count - shown, `more ${word}`)}`} onPress={() => column.act.toggle(key)} />
    </Box>
  )
}

function shownOf<T>(column: Column, key: string, list: readonly T[], shown: number): readonly T[] {
  return column.pane.open.includes(key) ? list : list.slice(0, shown)
}

function been(column: Column, trail: Trail, isNamesOnly: boolean): RenderElement {
  const { Box, Text } = column.ui
  const areas = areasOf(trail.files, [...trail.files, ...trail.earlier])
  const files = areas.reduce((sum, area) => sum + area.files, 0)
  const since = trail.compactions > 0 ? 'since the last compaction' : 'this session'
  const note = [files > 0 ? `${plural(files, 'file')} ${since}` : '', trail.agents > 0 ? `with ${plural(trail.agents, 'sub-agent')}` : ''].filter(one => one !== '').join(', ')
  return (
    <Box flexDirection="column">
      {heading(column.ui, 'Where this session has been', note)}
      {areas.length === 0 && !trail.isFailed && (
        <Text dimColor wrap="wrap">
          {trail.compactions > 0 ? 'No file read or edited since the last compaction.' : 'No file read or edited yet. The trail is read at the end of each turn.'}
        </Text>
      )}
      {areas.length > 0 && <Text dimColor>Ranked by files touched, not by tokens.</Text>}
      {areas.length > 0 && overview(column, areas, false)}
      {areas.map((area, index) => areaFiles(column, area, `area-${index}`, isNamesOnly, false, FILES_SHOWN))}
    </Box>
  )
}

function doings(area: Area): string {
  return [
    [area.read, 'read'],
    [area.edited, 'edited'],
    [area.searched, 'searched'],
  ]
    .filter(([count]) => count !== 0)
    .map(([count, word]) => `${count} ${word}`)
    .join(', ')
}

function overview(column: Column, areas: readonly Area[], isDim: boolean): RenderElement {
  const { Text } = column.ui
  const most = Math.max(...areas.map(area => area.files))
  const name = Math.min(NAME, Math.max(...areas.map(area => area.name.length)))
  const counts = areas.map(area => (area.files === 0 ? '' : plural(area.files, 'file')))
  const count = Math.max(...counts.map(one => one.length))
  const doing = Math.max(...areas.map(area => doings(area).length))
  const room = Math.min(24, column.width - name - count - doing - 6)
  return table(
    column.ui,
    areas.map((area, index) => (
      <Text dimColor={isDim} wrap="truncate-end">
        {cut(area.name, name).padEnd(name)} {(counts[index] ?? '').padStart(count)}
        {room >= 4 && <Text color={isDim ? undefined : 'claude'}>{`  ${bar(area.files, most, room).padEnd(room)}`}</Text>}
        <Text dimColor>{`  ${doings(area)}`}</Text>
      </Text>
    )),
  )
}

function areaFiles(column: Column, area: Area, key: string, isNamesOnly: boolean, isDim: boolean, shown: number): RenderElement {
  const { Box, Text } = column.ui
  const list = shownOf(column, key, area.touches, shown)
  const kinds = Math.max(...list.map(one => one.kinds.join(', ').length))
  const row = (one: TrailTouch): RenderElement => {
    const by = one.isAgentOnly ? ' (sub-agent)' : ''
    return (
      <Text dimColor={isDim} wrap="truncate-end">
        <Text dimColor={isDim || !one.kinds.includes('edited')}>{`  ${one.kinds.join(', ').padEnd(kinds)}  `}</Text>
        {cutStart(isNamesOnly ? nameOf(one.path) : one.label, column.width - kinds - by.length - 4)}
        {by !== '' && <Text dimColor>{by}</Text>}
      </Text>
    )
  }
  return (
    <Box flexDirection="column" marginTop={isDim ? 0 : 1}>
      <Text dimColor={isDim} bold={!isDim} wrap="truncate-end">
        {area.name}
      </Text>
      {table(column.ui, list.map(row))}
      {rest(column, key, area.touches.length, shown, 'path')}
    </Box>
  )
}

/** What the lists above leave out, and why: one plain line each, none at zero. */
function gaps(column: Column, trail: Trail): RenderElement | false {
  const { Box, Text } = column.ui
  const others = trail.others.reduce((sum, one) => sum + one.count, 0)
  const lines = [
    trail.shell > 0 ? `${plural(trail.shell, 'shell command')} run. The files they touched are not listed.` : '',
    others > 0 ? `${plural(others, 'other tool call')}: ${named(trail)}.` : '',
    trail.unnamed > 0 ? `${plural(trail.unnamed, 'file call')} named no full path, or one with hidden characters, and ${trail.unnamed === 1 ? 'is' : 'are'} not listed.` : '',
    trail.agentsUnread > 0 ? `${plural(trail.agentsUnread, 'sub-agent')} could not be read; the files touched there are not listed.` : '',
    trail.unreadable > 0 ? `${plural(trail.unreadable, 'message or call', 'messages or calls')} could not be read and ${trail.unreadable === 1 ? 'was' : 'were'} skipped.` : '',
    trail.unplaced > 0 ? `The repository of ${plural(trail.unplaced, 'folder')} could not be read, so ${trail.unplaced === 1 ? 'it is' : 'they are'} grouped by folder.` : '',
  ].filter(one => one !== '')
  const warnings = [
    trail.isPartial ? 'This list may be incomplete: the engine gave only the newest messages.' : '',
    trail.isFailed ? 'The latest read failed. This is the last good list.' : '',
    trail.isEarlierPartial ? 'Files touched before a compaction may be missing: that part could not be read in full.' : '',
  ].filter(one => one !== '')
  if (lines.length + warnings.length === 0) return false
  return (
    <Box flexDirection="column" marginTop={1}>
      {warnings.map(line => (
        <Text color="warning" wrap="wrap">
          ! {line}
        </Text>
      ))}
      {lines.map(line => (
        <Text dimColor wrap="wrap">
          {line}
        </Text>
      ))}
    </Box>
  )
}

const OTHERS_NAMED = 6

function named(trail: Trail): string {
  const top = trail.others.slice(0, OTHERS_NAMED).map(one => `${cut(one.name, 40)} ${one.count}`)
  const more = trail.others.length - top.length
  return `${top.join(', ')}${more > 0 ? `, and ${plural(more, 'more tool')}` : ''}`
}

function earlier(column: Column, trail: Trail, isNamesOnly: boolean): RenderElement | false {
  const { Box } = column.ui
  if (trail.earlier.length === 0) return false
  const areas = areasOf(trail.earlier, [...trail.files, ...trail.earlier])
  return (
    <Box flexDirection="column">
      {heading(column.ui, 'Before the last compaction', 'not touched since')}
      {overview(column, areas, true)}
      {areas.map((area, index) => areaFiles(column, area, `earlier-${index}`, isNamesOnly, true, EARLIER_SHOWN))}
    </Box>
  )
}

function drops(column: Column, trail: Trail, now: TrailLoaded): RenderElement | false {
  const { Box, Text } = column.ui
  const messages = now.used.find(one => one.id === 'messages')
  if (messages === undefined) return false
  const files = trail.files.filter(one => !one.isAgentOnly && one.kinds.some(kind => kind !== 'searched')).length
  const held = [files > 0 ? `what was read from or written to ${plural(files, 'file')}` : '', trail.mainShell > 0 ? `the output of ${plural(trail.mainShell, 'shell command')}` : ''].filter(one => one !== '').join(', and ')
  return (
    <Box flexDirection="column">
      {heading(column.ui, 'What a compaction would drop', `about ${tokens(messages.tokens)} tokens of messages`)}
      <Text wrap="wrap">A summary takes the place of the messages{held === '' ? '' : `, among them ${held}`}. The newest messages may be kept.</Text>
      <Text dimColor wrap="wrap">
        Instruction files, skills and tool schemas are counted apart from the messages.
      </Text>
      {now.compactsAt !== null && (
        <Text dimColor wrap="wrap">
          The engine compacts by itself at about {tokens(now.compactsAt)} tokens; {tokens(now.total)} are in use.
        </Text>
      )}
    </Box>
  )
}

function loaded(column: Column, isNamesOnly: boolean): RenderElement {
  const { Box, Text } = column.ui
  const { loaded: now, isLoadedFailed, isReading } = column.pane
  if (now === null) {
    return (
      <Box flexDirection="column">
        {heading(column.ui, 'What is loaded', '')}
        <Text dimColor wrap="wrap">
          {isReading ? 'Reading…' : isLoadedFailed ? 'The engine did not give its context breakdown. Press Refresh to ask again.' : 'The engine gives no context breakdown for this session yet.'}
        </Text>
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      {heading(column.ui, 'What is loaded', `${tokens(now.total)} of ${tokens(now.window)} tokens, ${Math.round(now.percent)}% (the engine's estimate)`)}
      {weights(column, 'used', now.used.map(one => ({ tokens: one.tokens, name: one.name, from: '' })))}
      {now.onDemand > 0 && (
        <Text dimColor wrap="wrap">
          Tool schemas of another {tokens(now.onDemand)} tokens load on demand and are not in the window.
        </Text>
      )}
      {list(
        column,
        'memory',
        'Instruction and memory files',
        now.memory.map(one => ({ tokens: one.tokens, from: one.type, name: isNamesOnly ? nameOf(one.path) : one.path })),
        plural(now.memory.length, 'file'),
      )}
      {now.skills !== null && list(column, 'skills', 'Skills', listed(now.skills.list), `${now.skills.included} of ${now.skills.total} in the listing, ${tokens(now.skills.tokens)} tokens`)}
      {list(
        column,
        'servers',
        'MCP tool schemas',
        now.servers.map(one => ({ tokens: one.tokens, from: one.name, name: [one.loaded > 0 ? `${plural(one.loaded, 'tool')} loaded` : '', one.onDemand > 0 ? `${one.onDemand} on demand` : ''].filter(part => part !== '').join(', ') })),
        plural(now.servers.length, 'server'),
      )}
      {list(column, 'agents', 'Custom agents', listed(now.agents), '')}
      {now.messages !== null && messages(column, now.messages)}
    </Box>
  )
}

type Weight = { tokens: number; from: string; name: string }

function listed(list: readonly TrailListed[]): Weight[] {
  return list.map(one => ({ tokens: one.tokens, from: one.source, name: one.name }))
}

function list(column: Column, key: string, title: string, rows: readonly Weight[], note: string): RenderElement | false {
  const { Box } = column.ui
  if (rows.length === 0) return false
  return (
    <Box flexDirection="column">
      {heading(column.ui, title, note)}
      {weights(column, key, rows)}
    </Box>
  )
}

/** Rows of tokens, where each came from and its name; bars only where there is nothing to say of the source. */
function weights(column: Column, key: string, rows: readonly Weight[]): RenderElement {
  const { Box, Text } = column.ui
  const shown = shownOf(column, key, rows, ROWS_SHOWN)
  const most = Math.max(...rows.map(one => one.tokens), 0)
  const from = Math.min(NAME, Math.max(...shown.map(one => one.from.length), 0))
  const name = Math.max(...shown.map(one => one.name.length), 0)
  const room = from > 0 ? 0 : Math.min(24, column.width - name - 10)
  return (
    <Box flexDirection="column">
      {table(
        column.ui,
        shown.map(one => (
          <Text wrap="truncate-end">
            {tokens(one.tokens).padStart(6)}
            {from > 0 && <Text dimColor>{`  ${cut(one.from, from).padEnd(from)}`}</Text>}
            {`  ${cutStart(one.name, Math.max(12, column.width - 10 - from)).padEnd(room >= 4 ? name : 0)}`}
            {room >= 4 && <Text color="claude">{`  ${bar(one.tokens, most, room)}`}</Text>}
          </Text>
        )),
      )}
      {rest(column, key, rows.length, ROWS_SHOWN, 'row')}
    </Box>
  )
}

function messages(column: Column, now: NonNullable<TrailLoaded['messages']>): RenderElement {
  const share = (count: number): string => `${Math.round((count / now.total) * 100)}%`
  return (
    <column.ui.Box flexDirection="column">
      {now.tools.length > 0 &&
        list(
          column,
          'tools',
          'Messages, by tool',
          now.tools.map(one => ({ tokens: one.tokens, from: `${share(one.tokens).padStart(4)}  ${one.name}`, name: `calls ${tokens(one.calls)}, results ${tokens(one.results)}` })),
          'share of the messages, never of one file',
        )}
      {list(
        column,
        'rest',
        'Messages, besides tools',
        now.rest.map(one => ({ tokens: one.tokens, from: share(one.tokens).padStart(4), name: one.name })),
        '',
      )}
    </column.ui.Box>
  )
}
