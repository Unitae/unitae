import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// The template side moved from the old tables (TemplatePart, TemplateServicePart and their allowed-role and room tables,
// and the parts / serviceParts relations of a kind or a schedule template) to the template items (plan 9b, 9c). Every
// file still on them is named here with how many uses it has, so a new one fails until it is decided, and a file that
// moves drops out: after plan 9c only the audit labels, the type shapes and the legacy labels named below still name them. The scan sees the delegates, the
// types, the relation keys in a query, a filter or a nested write (the event's old `parts` / `serviceParts` relations
// too, which the same drop removes) and the shared include constants; a result read through a property
// (`template.parts`) is seen by the typechecker, not here.

const ROOT = join(import.meta.dirname, '../..')
const SOURCE = /\.tsx?$/
const TESTS = /\.test[.-]/
const SKIPPED = ['generated', 'migrations', 'tests', 'paraglide']
const COMMENT_LINE = /^\s*(\/\/|\*|\/\*)/
const RELATION_ARGS = String.raw`(?:orderBy|where|include|select|some|none|every|create|createMany|connect|connectOrCreate|upsert|update|updateMany|delete|deleteMany|set)\b|\.\.\.`
const OLD_TEMPLATE_USE = new RegExp(
  [
    String.raw`\b(?:templatePart|templateServicePart|templatePartAllowedRole|templateServicePartAllowedRole|templatePartRoom|templatePartRooms|templateParts|templateServiceParts|templatePartAllowedRoles|templateServicePartAllowedRoles|allowedForTemplateParts|allowedForTemplateServiceParts|TemplatePart|TemplateServicePart|TemplatePartAllowedRole|TemplateServicePartAllowedRole|TemplatePartRoom|eventPart|eventServicePart|eventPartAllowedRole|eventServicePartAllowedRole|eventPartRoom|EventPart|EventServicePart|EventPartAllowedRole|EventServicePartAllowedRole|EventPartRoom)\b`,
    String.raw`\$(?:partsArgs|servicePartsArgs)\b`,
    String.raw`\b(?:parts|serviceParts)\s*:\s*(?:\{\s*(?:${RELATION_ARGS})|[A-Z_]{3,}\b)`,
    String.raw`(?:select|include)\s*:\s*\{[^}]*\b(?:parts|serviceParts)\s*:\s*true\b`,
  ].join('|'),
  'g',
)

/**
 * The old-table uses left per production file: the audit labels that name the old
 * entity types (the audit log keeps them, as the entities of past entries did).
 */
const LEFT: Record<string, number> = {
  // Type shapes of the old models (SameKeys, the personal-assignment types): no query, removed with the tables (9e).
  'app/features/events/server/item-projection.server.ts': 4,
  'app/features/events/server/personal-assignments.server.ts': 4,
  // A fixture projecting the old names of an event, not a query.
  'app/features/display-board/ui/dynamic/pdf/__fixtures__/board-sheets.ts': 3,
  // The cleanup of a congregation's old rows, children first, until the drop (plan 9e): a database a previous image
  // seeded holds them, and a congregation delete fails on their congregation FK. Nothing writes them any more.
  'app/database/demo/seed-demo.ts': 9,
  // The legacy entity types of notices written before the items (a notice keeps its type).
  'app/features/events/server/pending-notices.server.ts': 4,
  'app/features/events/server/duty-holder-kinds.server.ts': 1,
  'app/features/events/server/template-items.server.ts': 2,
  'app/features/settings/model/audit-entities.ts': 4,
  'app/features/settings/server/import-audit-consent.server.ts': 6,
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return SKIPPED.includes(name) ? [] : sources(path)
    return SOURCE.test(name) && !TESTS.test(name) ? [path] : []
  })
}

/** The uses of a file’s code, its comment lines left out. */
function uses(source: string): number {
  const code = source
    .split('\n')
    .filter(line => !COMMENT_LINE.test(line))
    .join('\n')
  return (code.match(OLD_TEMPLATE_USE) ?? []).length
}

describe('the reads and writes of the old template tables', () => {
  it('sees a delegate, a relation read, a relation filter and a nested write', () => {
    expect(uses('db.templatePart.findMany({ where: { congregationId } })')).toBe(1)
    expect(uses('include: { parts: { orderBy: { order: "asc" } } }')).toBe(1)
    expect(uses('where: { parts: { some: {} }, serviceParts: { none: {} } }')).toBe(2)
    expect(uses('data: { parts: { create: [{ name }] } }')).toBe(1)
    expect(uses('select: { id: true, serviceParts: true }')).toBe(1)
    expect(uses('// db.templatePart.findMany() in a comment')).toBe(0)
    expect(uses('const parts = { a: 1 }; items: { some: {} }')).toBe(0)
  })

  it('counts, per production file, the uses left of the old template tables', () => {
    const found: Record<string, number> = {}
    for (const path of sources(ROOT)) {
      const count = uses(readFileSync(path, 'utf8'))
      if (count > 0) found[join('app', relative(ROOT, path))] = count
    }
    expect(found).toEqual(LEFT)
  })
})
