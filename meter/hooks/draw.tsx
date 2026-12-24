// The elements: what the footer and the band look like. No state is read here.
import type { Elements, RenderElement } from 'claude-code'

import type { Segment } from './text'

/** The elements the meter draws with; the same names on both surfaces. */
export type Ui = Pick<Elements['terminal'], 'Box' | 'Button' | 'Text'>

/**
 * The meter after `beneath`, which is what Claude Code and any other mod draw in
 * the same place. `isBare` says that is nothing to see, so no separator leads.
 */
export function drawFooter(ui: Ui, beneath: RenderElement, isBare: boolean, segments: readonly Segment[]): RenderElement {
  const { Box, Text } = ui
  return (
    <Box>
      {beneath}
      <Text>
        {segments.map((segment, index) => (
          <Text key={`part-${index}`}>
            {(index > 0 || !isBare) && <Text dimColor> · </Text>}
            <Text color={segment.tone} bold={segment.isBold}>
              {segment.text}
            </Text>
          </Text>
        ))}
      </Text>
    </Box>
  )
}

export function drawBand(ui: Ui, line: 'handoff' | 'limit', text: string, onHide: () => void): RenderElement {
  const { Box, Button, Text } = ui
  return (
    <Box>
      <Text color={line === 'limit' ? 'error' : 'warning'}>{text} </Text>
      <Button key="hide" label="Hide" onPress={onHide} />
    </Box>
  )
}
