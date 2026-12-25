import type { Register } from 'claude-code'

import { createPublisher, end, hearFigures, hearRequest, hearResponse, hearState, start, withdraw } from './publisher'

// Every hook here only listens: it hands on what the engine answers. None is on
// an event that carries a prompt, an answer or a tool's input, but for
// `turn.step`, whose stream is passed through unread.
export const register: Register = (on, options) => {
  const isOn = options.publish !== false
  const own = createPublisher()

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (isOn) start($, own)
    else void withdraw($)
    return started
  })
  if (!isOn) return

  on('session.state', async ($, e, next) => {
    hearState($, own, e.status)
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    hearFigures($, own)
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    hearRequest($, own, e.agentId === undefined ? { effort: e.effort } : null)
    const response = yield* next(e)
    hearResponse($, own)
    return response
  })

  on('session.end', async ($, e, next) => {
    const removal = end($, own, e.sessionId, e.reason === 'clear' || e.reason === 'resume')
    const ended = await next(e)
    await removal
    return ended
  })
}
