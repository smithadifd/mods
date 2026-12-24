import type { Elements } from 'claude-code'

import type { DenialsLog, DenialsRow, DenialsTally } from '../types'
import { listed, segment, tally } from './model'

/** Words and boxes only: the pane has no button, so nothing on it can retry or allow a call. */
export type Ui = Pick<Elements['terminal'], 'Box' | 'Text'>

export type Frame = { columns: number; isGlance: boolean }

const TIME = 10
const VERDICT = 11
/** Under this many columns who decided goes on a line of its own. */
const NARROW = 70

const VERDICTS = {
  deny: { mark: '✖', word: 'denied', color: 'error' },
  ask: { mark: '?', word: 'asked', color: 'warning' },
} as const

function clock(at: number): string {
  const time = new Date(at)
  return [time.getHours(), time.getMinutes(), time.getSeconds()].map(part => String(part).padStart(2, '0')).join(':')
}

/** Who decided, in words; what the verdict does not carry is said to be not reported. */
export function decider(row: DenialsRow): string {
  if (row.by === 'not reported') return 'by: not reported'
  return row.detail === null ? `by ${row.by}` : `by ${row.by} ${row.detail}`
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

function Tools(ui: Ui, counts: DenialsTally, width: number) {
  const { Box, Text } = ui
  return (
    <Box flexDirection="column" mono>
      <Text weight="semibold">By tool</Text>
      {counts.byTool.map(one => (
        <Box flexDirection="row">
          <Box width={width} flexShrink={0} paddingRight={2}>
            <Text wrap="truncate-middle">{one.tool}</Text>
          </Box>
          <Box width={VERDICT} flexShrink={0}>
            <Text dimColor={one.denied === 0}>{one.denied === 0 ? '–' : `${one.denied} denied`}</Text>
          </Box>
          <Text dimColor={one.asked === 0}>{one.asked === 0 ? '–' : `${one.asked} asked`}</Text>
        </Box>
      ))}
    </Box>
  )
}

function Call(ui: Ui, row: DenialsRow, width: number, isNarrow: boolean) {
  const { Box, Text } = ui
  const verdict = VERDICTS[row.decision]
  const who = `${decider(row)}${row.isSubagent ? ', in a subagent' : ''}`
  return (
    <Box flexDirection="column" mono>
      <Box flexDirection="row">
        <Box width={TIME} flexShrink={0}>
          <Text dimColor>{clock(row.at)}</Text>
        </Box>
        <Box width={VERDICT} flexShrink={0}>
          <Text color={verdict.color}>{`${verdict.mark} ${verdict.word}`}</Text>
        </Box>
        <Box width={width} flexShrink={0} paddingRight={2}>
          <Text wrap="truncate-middle">{row.tool}</Text>
        </Box>
        {!isNarrow && <Text wrap="truncate-end">{who}</Text>}
      </Box>
      <Box flexDirection="column" paddingLeft={isNarrow ? 2 : TIME}>
        {isNarrow && <Text>{who}</Text>}
        <Text wrap="truncate-end">{row.line === '' ? 'the call carries no text' : row.line}</Text>
        <Text dimColor>{row.reason === null ? 'reason: not reported' : `reason: ${row.reason}`}</Text>
      </Box>
    </Box>
  )
}

export function draw(ui: Ui, log: DenialsLog, frame: Frame) {
  const { Box, Text } = ui
  const counts = tally(log)
  const summary = segment(counts)
  if (summary === null) return <Text dimColor>No call was denied or asked about in this session.</Text>
  if (frame.isGlance) return <Text>{summary}</Text>

  const rows = listed(log)
  const unlisted = counts.denied + counts.asked - rows.length
  const isNarrow = frame.columns < NARROW
  const longest = Math.max(...counts.byTool.map(one => one.tool.length), ...rows.map(row => row.tool.length))
  // Whatever the width, a tool's name leaves room for the columns beside it.
  const width = Math.max(6, Math.min(longest + 2, isNarrow ? frame.columns - TIME - VERDICT : 28))
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column">
        <Text weight="semibold">{`${summary} in this session`}</Text>
        <Text dimColor>What a person answered to an ask is not reported, so it is not shown here.</Text>
        {counts.unattended > 0 && <Text dimColor>{`For ${plural(counts.unattended, 'ask', 'asks')} the engine named nobody who could answer.`}</Text>}
      </Box>
      {Tools(ui, counts, width)}
      {rows.length > 0 && (
        <Box flexDirection="column" gap={1}>
          <Text weight="semibold">Calls, newest first</Text>
          {rows.map(row => Call(ui, row, width, isNarrow))}
        </Box>
      )}
      {unlisted > 0 && <Text dimColor>{`${plural(unlisted, 'earlier call is', 'earlier calls are')} counted above and no longer listed.`}</Text>}
    </Box>
  )
}
