import type { Diagnostic, RunResult } from './output'

export interface Annotation {
  annotation_level: 'failure' | 'warning'
  end_line: number
  message: string
  path: string
  start_line: number
  title: string
}

export type Conclusion = 'failure' | 'neutral' | 'success'

export interface Finding {
  line: number
  message: string
  path: string
  ruleId: string
  severity: Diagnostic['severity']
  suggestion?: string
}

export interface SummaryContext {
  repository: string
  runUrl?: string
  serverUrl: string
  sha: string
  /** The cost of the run, from `formatUsage`. */
  usage: string
}

/** Identifies the summary comment so that later runs rewrite it instead of adding another one. */
export const summaryMarker = '<!-- alint-summary -->'

const suggestionParagraph = /\n\s*Suggestion:/u

// GitHub rejects a comment or a check summary above 65535 characters.
// The row count keeps the table readable. The length budget keeps it under the GitHub limit,
// because one row can hold a long message and a long suggestion.
// JavaScript counts UTF-16 code units. That count is never less than the GitHub count, so the budget is safe.
const maxSummaryRows = 100
export const maxSummaryLength = 60_000

export function formatSummary(findings: readonly Finding[], context: SummaryContext): string {
  const icon = toConclusion(findings) === 'failure' ? '❌' : findings.length > 0 ? '⚠️' : '✅'
  const shortSha = context.sha.slice(0, 7)
  const head = [summaryMarker, `### ${icon} alint · ${formatTitle(findings)}`, '']
  const footer = [
    `Commit \`${shortSha}\``,
    context.runUrl === undefined ? undefined : `[run](${context.runUrl})`,
    context.usage,
  ].filter(part => part !== undefined)
  const tail = ['', `<sub>${footer.join(' · ')}</sub>`]

  if (findings.length === 0) {
    return [...head, `Checked the changes at \`${shortSha}\`.`, ...tail].join('\n')
  }

  const table = ['| | Location | Rule | Finding |', '| --- | --- | --- | --- |']
  // Reserve room for the overflow line. Its count never has more digits than the finding count.
  const overflowReserve = formatOverflow(findings.length).join('\n').length + 1
  let length = [...head, ...table, ...tail].join('\n').length + overflowReserve

  for (const finding of findings.slice(0, maxSummaryRows)) {
    const row = formatRow(finding, context)

    // Each row also adds the line break before it.
    if (length + 1 + row.length > maxSummaryLength) {
      break
    }

    table.push(row)
    length += 1 + row.length
  }

  const shown = table.length - 2
  const overflow = findings.length > shown ? formatOverflow(findings.length - shown) : []

  // A table without rows renders as an empty header, so it goes away.
  return [...head, ...(shown > 0 ? table : []), ...overflow, ...tail].join('\n')
}

export function formatTitle(findings: readonly Finding[]): string {
  if (findings.length === 0) {
    return 'No findings'
  }

  const errors = findings.filter(finding => finding.severity === 'error').length
  const warnings = findings.length - errors

  return [
    errors > 0 ? pluralize(errors, 'error') : undefined,
    warnings > 0 ? pluralize(warnings, 'warning') : undefined,
  ].filter(part => part !== undefined).join(', ')
}

/** States the cost of a run, so that a reader can see from the check run whether the cache works. */
export function formatUsage(result: Pick<RunResult, 'execution' | 'usage'>): string {
  const tokens = `${result.usage.inputTokens.toLocaleString('en-US')} input / ${result.usage.outputTokens.toLocaleString('en-US')} output tokens`

  return result.execution === undefined
    ? tokens
    : `${pluralize(result.execution.completed, 'rule run')}, ${result.execution.cached} cached · ${tokens}`
}

export function toAnnotations(findings: readonly Finding[]): Annotation[] {
  return findings.map(finding => ({
    annotation_level: finding.severity === 'error' ? 'failure' : 'warning',
    end_line: finding.line,
    message: finding.suggestion === undefined ? finding.message : `${finding.message}\n\n${finding.suggestion}`,
    path: finding.path,
    start_line: finding.line,
    title: finding.ruleId,
  }))
}

export function toConclusion(findings: readonly Finding[]): Conclusion {
  if (findings.some(finding => finding.severity === 'error')) {
    return 'failure'
  }

  return findings.length > 0 ? 'neutral' : 'success'
}

/** Converts diagnostics to findings with repository-relative paths. Errors come first. */
export function toFindings(
  diagnostics: readonly Diagnostic[],
  toRepositoryPath: (filePath: string) => string,
): Finding[] {
  return diagnostics
    .map((diagnostic): Finding => {
      // Some rules append the remediation to the message as a `Suggestion:` paragraph.
      // https://github.com/alint-dev/alint/blob/ab0be9a/packages/plugin-js/src/rules/no-mixed-layers-without-abstraction/rule.ts#L391-L396
      const [message = '', ...paragraphs] = diagnostic.message.split(suggestionParagraph)

      return {
        // A diagnostic without a location is about the whole file. An annotation needs a line.
        line: diagnostic.loc?.start.line ?? 1,
        message: message.trim(),
        path: toRepositoryPath(diagnostic.filePath),
        ruleId: diagnostic.ruleId,
        severity: diagnostic.severity,
        suggestion: suggestionFrom(diagnostic.evidence) ?? (paragraphs.join('\n').trim() || undefined),
      }
    })
    .sort((a, b) =>
      Number(b.severity === 'error') - Number(a.severity === 'error')
      || a.path.localeCompare(b.path)
      || a.line - b.line,
    )
}

function escapeCell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll(/\s*\n\s*/gu, ' ')
}

function formatOverflow(count: number): string[] {
  return ['', `${count} more findings are in the check annotations.`]
}

function formatRow(finding: Finding, context: SummaryContext): string {
  const link = `${context.serverUrl}/${context.repository}/blob/${context.sha}/${encodeURI(finding.path)}#L${finding.line}`
  const detail = finding.suggestion === undefined
    ? escapeCell(finding.message)
    : `${escapeCell(finding.message)}<br><sub>💡 ${escapeCell(finding.suggestion)}</sub>`

  return `| ${finding.severity === 'error' ? '❌' : '⚠️'} | [\`${finding.path}:${finding.line}\`](${link}) | \`${finding.ruleId}\` | ${detail} |`
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

// Declarative rules and `@alint-js/plugin-js` rules put the remediation text in `evidence.suggestion`.
function suggestionFrom(evidence: unknown): string | undefined {
  if (typeof evidence !== 'object' || evidence === null || !('suggestion' in evidence) || typeof evidence.suggestion !== 'string') {
    return undefined
  }

  return evidence.suggestion.trim() || undefined
}
