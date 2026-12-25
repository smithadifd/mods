// The one place that starts the ledger command.
import type { EngineInterface } from 'claude-code'

import { argvFor } from './cli'
import type { Cli, Ran, Verb } from './cli'

const TIMEOUT_MS = 60_000

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Runs one read verb; `argvFor` refuses any other. */
export async function exec($: EngineInterface, cli: Cli, verb: Verb, args: readonly string[]): Promise<Ran> {
  const init = cli.cwd === undefined ? { timeoutMs: TIMEOUT_MS } : { cwd: cli.cwd, timeoutMs: TIMEOUT_MS }
  try {
    return await $.process.run(argvFor(cli, verb, args), init)
  } catch (error) {
    throw new Error(`could not run ${cli.argv.join(' ')}: ${message(error)}`)
  }
}
