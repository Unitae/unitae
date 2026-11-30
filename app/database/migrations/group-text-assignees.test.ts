import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// The group and text holders' migration (spec D13, D61) is expand-only and idempotent: read from the shipped file, so
// a later edit of it is what this checks. Its drops are never run here: the shape says what a second run would do.

const sql = readFileSync(join(import.meta.dirname, '20261215090000_group_text_assignees', 'migration.sql'), 'utf8')
const statements = sql
  .split('\n')
  .filter(line => !line.trimStart().startsWith('--'))
  .join('\n')
  .split(';')
  .map(statement => statement.trim().replace(/\s+/g, ' '))
  .filter(Boolean)

const ADD_COLUMN = /ADD COLUMN/
const ADD_CONSTRAINT = /ADD CONSTRAINT "([^"]+)"/
const DESTRUCTIVE = /DROP (TABLE|COLUMN)|DELETE FROM|UPDATE "|TRUNCATE/i

describe('20261215090000_group_text_assignees', () => {
  it('adds each column only if missing', () => {
    const columns = statements.filter(statement => ADD_COLUMN.test(statement))
    expect(columns).toHaveLength(8)
    for (const statement of columns) expect(statement).toContain('ADD COLUMN IF NOT EXISTS')
  })

  it('drops each constraint it adds, if it exists, right before adding it', () => {
    const added = statements.flatMap((statement, index) => {
      const name = ADD_CONSTRAINT.exec(statement)?.[1]
      return name == null ? [] : [{ name, index }]
    })
    expect(added.map(each => each.name)).toEqual(['Item_assigneeGroupId_fkey', 'Item_assignee_check'])
    for (const { name, index } of added) {
      expect(statements[index - 1]).toBe(`ALTER TABLE "Item" DROP CONSTRAINT IF EXISTS "${name}"`)
    }
  })

  it('creates its index only if missing', () => {
    expect(statements).toContain('CREATE INDEX IF NOT EXISTS "Item_assigneeGroupId_idx" ON "Item"("assigneeGroupId")')
  })

  it('keeps one holder at most, and leaves every existing row as it is', () => {
    expect(sql).toContain('num_nonnulls("assigneeId", "assigneeGroupId", "assigneeText") <= 1')
    expect(statements.filter(statement => DESTRUCTIVE.test(statement))).toEqual([])
    expect(sql).toContain('ON DELETE SET NULL')
  })
})
