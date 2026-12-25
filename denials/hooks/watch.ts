/**
 * Watches one verdict on its way back to the engine, and answers with the very object the engine's step settled on.
 *
 * `before` and `after` are bookkeeping: synchronous, and whatever they throw is dropped. The step stands outside both
 * `try` blocks, so a chain that rejects still rejects. The hooks built on this take no `.catch` that answers a verdict:
 * where a whole hook fails, the engine drops it and its own verdict stands.
 */
export async function watched<V>(step: () => Promise<V>, before: () => void, after: (verdict: V) => void): Promise<V> {
  let isCounted = true
  try {
    before()
  } catch {
    // Nothing is counted for this call; the verdict is not ours to touch.
    isCounted = false
  }
  const verdict = await step()
  try {
    if (isCounted) after(verdict)
  } catch {
    // As above.
  }
  return verdict
}
