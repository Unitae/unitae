import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// The template side moves from the old tables (TemplatePart, TemplateServicePart and their allowed-role and room tables,
// and the parts / serviceParts relations of a kind or a schedule template) to the template items (plan 9b-1, PR 9b-1a
// for the event side). Every reader still on the old tables is named here with how many uses it has, so a new one fails
// until it is decided, and a file that moves drops out. Writers stay on the old tables until 9b-3. The scan sees the
// delegates, the types, the relation keys in a query and the shared include constants; a result read through a
// property (`template.parts`) is seen by the typechecker, not here.

const ROOT = join(import.meta.dirname, '../..')
const SOURCE = /\.tsx?$/
const TESTS = /\.test[.-]/
const COMMENT_LINE = /^\s*(\/\/|\*|\/\*)/
const OLD_TEMPLATE_USE =
  /\b(?:templatePart|templateServicePart|templatePartAllowedRole|templateServicePartAllowedRole|templatePartRoom|templatePartRooms|templateParts|templateServiceParts|templatePartAllowedRoles|templateServicePartAllowedRoles|allowedForTemplateParts|allowedForTemplateServiceParts|TemplatePart|TemplateServicePart|TemplatePartAllowedRole|TemplateServicePartAllowedRole|TemplatePartRoom)\b|\$(?:partsArgs|servicePartsArgs)\b|\b(?:parts|serviceParts)\s*:\s*(?:\{\s*(?:orderBy|where|include|select|\.\.\.)|[A-Z_]{3,}\b)|(?:select|include)\s*:\s*\{[^}]*\b(?:parts|serviceParts)\s*:\s*true\b/g

/** The old-table uses left per production file, the files out of 9b-1a’s scope and the ones it moves still to move. */
const LEFT: Record<string, number> = {
  'app/features/events/server/allowed-roles.server.ts': 6,
  'app/features/events/server/delete-schedule-template.server.ts': 2,
  'app/features/events/server/duplicate-schedule-template.server.ts': 6,
  'app/features/events/server/duty-holder-kinds.server.ts': 1,
  'app/features/events/server/event-templates.server.ts': 2,
  'app/features/events/server/events-auth.server.ts': 2,
  'app/features/events/server/give-programme.server.ts': 9,
  'app/features/events/server/kind-schedule-templates.server.ts': 2,
  'app/features/events/server/part-presets.queries.ts': 1,
  'app/features/events/server/part-presets.server.ts': 2,
  'app/features/events/server/programme-creation.queries.ts': 3,
  'app/features/events/server/reorder-services.server.ts': 2,
  'app/features/events/server/schedule-add.server.ts': 3,
  'app/features/events/server/schedule-template-settings.queries.ts': 1,
  'app/features/events/server/schedule-templates.server.ts': 7,
  'app/features/events/server/template-items.server.ts': 12,
  'app/features/events/server/template-rooms.server.ts': 4,
  'app/features/events/server/template-sections.server.ts': 6,
  'app/features/settings/model/audit-entities.ts': 2,
  'app/features/settings/routes/part-types.tsx': 1,
  'app/features/settings/server/export-congregation.server.ts': 5,
  'app/features/settings/server/import-audit-consent.server.ts': 3,
  'app/features/settings/server/import-event-templates.server.ts': 4,
  'app/features/settings/server/import-template-rooms.server.ts': 2,
  'app/features/settings/server/schedule-template-items.queries.ts': 5,
  'app/shared/domain/role-reservations.server.ts': 7,
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return ['database', 'tests', 'paraglide'].includes(name) ? [] : sources(path)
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
  it('counts, per production file, the uses left of the old template tables', () => {
    const found: Record<string, number> = {}
    for (const path of sources(ROOT)) {
      const count = uses(readFileSync(path, 'utf8'))
      if (count > 0) found[join('app', relative(ROOT, path))] = count
    }
    expect(found).toEqual(LEFT)
  })
})
