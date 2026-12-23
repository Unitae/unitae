#!/usr/bin/env tsx
// File-size budget check. Enforces the limits documented in
// docs/development/architecture-conventions.md (Wave 2 of the
// refactor/architecture-conventions initiative).
//
// Usage:
//   pnpm test:file-sizes         # fail on hard violations, warn on soft
//   pnpm test:file-sizes --json  # machine-readable output
//
// Tests, generated code, and migration SQL are exempt by pattern.
// Pre-existing oversized files (snapshotted when Wave 2 lands) are in
// EXEMPT_FILES with a ceiling: an exempt file may not grow past the line
// count recorded for it. An entry whose file is gone, or back under its hard
// limit, fails the check: delete the entry.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

interface Budget {
  /** Match against the POSIX-style path relative to repo root. */
  pattern: RegExp
  soft: number
  hard: number
  label: string
}

const BUDGETS: Budget[] = [
  {
    pattern: /\.(server|aggregate|queries|policy|workflow)\.tsx?$/,
    soft: 200,
    hard: 350,
    label: 'service file',
  },
  {
    // Server code without a service suffix (helpers, fixtures' callers, `*.server`-less modules under server/ or jobs/).
    pattern: /^app\/(features\/[^/]+|shared\/[^/]+)\/(server|jobs)\/[^/]+\.tsx?$/,
    soft: 200,
    hard: 350,
    label: 'server file',
  },
  {
    pattern: /^app\/features\/[^/]+\/routes\/.*\.tsx$/,
    soft: 150,
    hard: 300,
    label: 'route component',
  },
  {
    pattern: /\/ui\/.*\.tsx$/,
    soft: 200,
    hard: 400,
    label: 'ui component',
  },
  {
    pattern: /\/model\/[^/]+\.ts$/,
    soft: 200,
    hard: 400,
    label: 'model file',
  },
]

const EXEMPT_PATTERNS: RegExp[] = [
  /\.(test|integration\.test|spec)\.tsx?$/,
  /^app\/database\/generated\//,
  /^app\/database\/migrations\//,
  /^app\/i18n\/paraglide\//,
]

// Snapshot of files already over the hard budget when Wave 2 of
// refactor/architecture-conventions landed. New files do NOT get
// grandfathered: they must respect the budgets at creation time. The value is
// the file's line count when it was recorded, and it is the file's ceiling.
const EXEMPT_FILES = new Map<string, number>([
  // Service files >350L.
  ['app/shared/domain/roles.server.ts', 402],
  // Already over when `.server.tsx` files came under the service budget.
  ['app/features/events/server/notifications.server.tsx', 392],

  // UI components >400L.
  ['app/features/territories/ui/TerritoryAttributionDocument.tsx', 427],
])

interface Violation {
  file: string
  lines: number
  budget?: Budget
  severity: 'soft' | 'hard'
  /** Set for the exemption-list failures, which have no budget limit to quote. */
  reason?: string
}

function isExempt(rel: string): boolean {
  return EXEMPT_PATTERNS.some(p => p.test(rel))
}

function countLines(fullPath: string): number {
  return readFileSync(fullPath, 'utf8').split('\n').length
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

function toPosix(p: string): string {
  return sep === '/' ? p : p.split(sep).join('/')
}

/** An exempt file fails when it has shrunk under its hard budget or grown past its ceiling. */
function checkExempt(rel: string, lines: number, budget: Budget, ceiling: number): Violation | undefined {
  if (lines <= budget.hard) {
    return {
      file: rel,
      lines,
      budget,
      severity: 'hard',
      reason: `now ${lines} lines, under its ${budget.hard}-line hard budget: remove its EXEMPT_FILES entry`,
    }
  }
  if (lines > ceiling) {
    return {
      file: rel,
      lines,
      budget,
      severity: 'hard',
      reason: `${lines} lines, over its recorded ceiling of ${ceiling}: split it instead of growing it`,
    }
  }
  return undefined
}

/** A file that is not exempt fails at its hard budget, and warns at its soft budget. */
function classify(rel: string, lines: number, budget: Budget): Violation | undefined {
  if (lines > budget.hard) return { file: rel, lines, budget, severity: 'hard' }
  if (lines > budget.soft) return { file: rel, lines, budget, severity: 'soft' }
  return undefined
}

/** The violation for one budgeted file: exempt files are checked against their ceiling. */
function violationFor(rel: string, lines: number, budget: Budget, seenExempt: Set<string>): Violation | undefined {
  const ceiling = EXEMPT_FILES.get(rel)
  if (ceiling === undefined) return classify(rel, lines, budget)
  seenExempt.add(rel)
  return checkExempt(rel, lines, budget, ceiling)
}

/** Exemption entries whose file was not found under app/, so they must be deleted. */
function missingExempt(seenExempt: Set<string>): Violation[] {
  return [...EXEMPT_FILES.keys()]
    .filter(rel => !seenExempt.has(rel))
    .map(rel => ({
      file: rel,
      lines: 0,
      severity: 'hard' as const,
      reason: 'missing, or no longer under a size budget: remove its EXEMPT_FILES entry',
    }))
}

function check(): { violations: Violation[]; checked: number } {
  const root = process.cwd()
  const files = walk(join(root, 'app'))
  const violations: Violation[] = []
  const seenExempt = new Set<string>()
  let checked = 0

  for (const fullPath of files) {
    const rel = toPosix(relative(root, fullPath))
    const budget = isExempt(rel) ? undefined : BUDGETS.find(b => b.pattern.test(rel))
    if (!budget) continue

    checked++
    const violation = violationFor(rel, countLines(fullPath), budget, seenExempt)
    if (violation) violations.push(violation)
  }

  violations.push(...missingExempt(seenExempt))
  return { violations, checked }
}

function formatViolation(v: Violation): string {
  if (v.reason !== undefined || v.budget === undefined) return `  ${v.file}  (${v.reason ?? 'unknown'})`
  const limit = v.severity === 'hard' ? v.budget.hard : v.budget.soft
  return `  ${v.file}  (${v.lines} lines > ${limit} ${v.severity}, ${v.budget.label})`
}

function main(): void {
  const json = process.argv.includes('--json')
  const { violations, checked } = check()

  if (json) {
    process.stdout.write(`${JSON.stringify({ checked, violations }, null, 2)}\n`)
    process.exit(violations.some(v => v.severity === 'hard') ? 1 : 0)
  }

  const soft = violations.filter(v => v.severity === 'soft')
  const hard = violations.filter(v => v.severity === 'hard')

  if (soft.length > 0) {
    process.stderr.write(`\n⚠️  ${soft.length} file(s) over the soft budget:\n`)
    for (const v of soft) process.stderr.write(`${formatViolation(v)}\n`)
  }

  if (hard.length > 0) {
    process.stderr.write(`\n❌ ${hard.length} file(s) over the hard budget:\n`)
    for (const v of hard) process.stderr.write(`${formatViolation(v)}\n`)
    process.stderr.write(
      '\nSee docs/development/architecture-conventions.md#file-size-budgets for the rules.\n' +
        'New files cannot be grandfathered; split into smaller modules instead.\n\n',
    )
    process.exit(1)
  }

  process.stdout.write(`✅ ${checked} file(s) within budget`)
  if (soft.length > 0) process.stdout.write(` (${soft.length} over soft limit, not blocking)`)
  process.stdout.write('\n')
}

main()
