import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'

// The kept workbooks' table as the migration leaves it. Read from the catalogue, so the check holds whatever the
// data: it runs as the schema owner (DB_URL), and the forced flag is what makes the owner subject to the policy too.
const adapter = new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 })
const testDb = new PrismaClient({ adapter })

afterAll(async () => {
  await testDb.$disconnect()
})

const SESSION_SCOPE = /app\.congregation_id/
const CONGREGATION_COLUMN = /"congregationId"/

describe('the Workbook table', () => {
  it('is row-level secured, and forced so that its owner is bound too', async () => {
    const rows = await testDb.$queryRawUnsafe<{ relrowsecurity: boolean; relforcerowsecurity: boolean }[]>(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'Workbook'`,
    )
    expect(rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])
  })

  it('has one tenant_isolation policy, scoped on the congregation the session names', async () => {
    const policies = await testDb.$queryRawUnsafe<{ policyname: string; expression: string }[]>(
      `SELECT polname AS policyname, pg_get_expr(polqual, polrelid) AS expression FROM pg_policy
       WHERE polrelid = '"Workbook"'::regclass`,
    )
    expect(policies.map(policy => policy.policyname)).toEqual(['tenant_isolation'])
    const [policy] = policies
    expect(policy?.expression).toMatch(SESSION_SCOPE)
    expect(policy?.expression).toMatch(CONGREGATION_COLUMN)
  })
})
