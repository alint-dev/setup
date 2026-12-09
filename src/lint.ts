import type { RunResult } from './output'

import { x } from 'tinyexec'

import { parseRunResult } from './output'

/** Splits a whitespace/newline-delimited flags input into CLI arguments, respecting single and double quotes. */
export function parseFlags(input: string): string[] {
  const args: string[] = []
  let current = ''
  let quote: '"' | '\'' | undefined

  for (const ch of input) {
    if (quote !== undefined) {
      if (ch === quote) {
        quote = undefined
      }
      else {
        current += ch
      }
      continue
    }

    if (ch === '"' || ch === '\'') {
      quote = ch
      continue
    }

    if (/\s/u.test(ch)) {
      if (current.length > 0) {
        args.push(current)
        current = ''
      }
      continue
    }

    current += ch
  }

  if (current.length > 0) {
    args.push(current)
  }

  return args
}

/** Runs `alint --format json` with optional extra flags on the targets and returns the parsed result. */
export async function runAlint(
  command: string,
  targets: readonly string[],
  cwd: string,
  flags: readonly string[] = [],
): Promise<RunResult> {
  const result = await x(command, ['--format', 'json', ...flags, ...targets], { nodeOptions: { cwd } })

  // alint returns 1 when a diagnostic is an error. The check run reports that, so only 2 and above stop the action.
  if (result.exitCode !== 0 && result.exitCode !== 1) {
    throw new Error(`alint exited with code ${result.exitCode}.\n${result.stderr || result.stdout}`)
  }

  return parseRunResult(result.stdout)
}
