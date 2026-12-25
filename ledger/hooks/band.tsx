// The band above the prompt. No state is read here.
import type { RenderElement } from 'claude-code'

import type { Ui } from './screens'

/** The count of open asks with its two buttons, under `beneath`: what Claude Code and any other mod draw in the same place. */
export function drawAsksBand(ui: Pick<Ui, 'Box' | 'Button' | 'Text'>, beneath: RenderElement, text: string, act: { open: () => void; hide: () => void }): RenderElement {
  const { Box, Button, Text } = ui
  return (
    <Box flexDirection="column">
      {beneath}
      <Box gap={1} flexWrap="wrap">
        <Text color="claude">? {text}</Text>
        <Button key="asks-open" label="Needs you" onPress={act.open} />
        <Button key="asks-hide" label="Hide" onPress={act.hide} />
      </Box>
    </Box>
  )
}
