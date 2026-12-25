// The elements: what the meter and the band look like. No state is read here.
import type { Elements, RenderElement } from 'claude-code'

import type { Line } from '../types'
import { columnsOf, SEPARATOR } from './text'
import type { Segment } from './text'

/** The elements the meter draws with; the same names on both surfaces. */
export type Ui = Pick<Elements['terminal'], 'Box' | 'Button' | 'Text'>

/** How many columns a line of a command's output takes, its colors and links left out. */
export function printedWidth(output: string): number {
  const shown = output.replace(/\u001b\[[0-9;:]*m/g, '').replace(/\u001b\]8;[^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
  // A tab is counted at its widest.
  return Math.max(...shown.replace(/\t/g, ' '.repeat(8)).split('\n').map(columnsOf))
}

/** How many columns a drawing takes, near enough: its words, with `engineWidth` for Claude Code's own part. */
export function drawnWidth(node: unknown, engineWidth: number): number {
  if (typeof node === 'string') return columnsOf(node)
  if (typeof node !== 'object' || node === null) return 0
  const { type, props, children } = node as { type?: unknown; props?: { label?: unknown }; children?: unknown }
  if (type === 'engine') return engineWidth
  const label = typeof props?.label === 'string' ? columnsOf(props.label) : 0
  const inside: unknown[] = Array.isArray(children) ? children : []
  return inside.reduce((sum: number, child) => sum + drawnWidth(child, engineWidth), label)
}

/**
 * The meter after `beneath`, which is what Claude Code and any other mod draw in
 * the same place. `isBare` says that is nothing to see, so no separator leads.
 */
export function drawMeter(ui: Ui, beneath: RenderElement, isBare: boolean, segments: readonly Segment[]): RenderElement {
  const { Box, Text } = ui
  return (
    <Box>
      {beneath}
      <Text wrap="truncate-end">
        {segments.map((segment, index) => (
          <Text key={`part-${index}`}>
            {(index > 0 || !isBare) && <Text dimColor>{SEPARATOR}</Text>}
            <Text {...(segment.tone === null ? {} : { color: segment.tone })} bold={segment.isBold}>
              {segment.text}
            </Text>
          </Text>
        ))}
      </Text>
    </Box>
  )
}

/** The band, with whatever else is drawn above the prompt kept under it. */
export function drawBand(ui: Ui, beneath: RenderElement, line: Line, text: string, onHide: () => void): RenderElement {
  const { Box, Button, Text } = ui
  return (
    <Box flexDirection="column">
      <Box>
        <Text color={line === 'limit' ? 'error' : 'warning'}>{text} </Text>
        <Button key="hide" label="Hide" onPress={onHide} />
      </Box>
      {beneath}
    </Box>
  )
}
