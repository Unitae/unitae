import { PrismaPg } from '@prisma/adapter-pg'
import { type Prisma, PrismaClient } from '~/database/generated/client'
import type { WorkbookWeek } from '~/features/workbook/model/workbook.type'
import type { TransactionClient } from '~/shared/infra/db.server'
import { type FixtureItem, writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

// A congregation of its own for the workbook's integration tests: the midweek kind, its seeded part types, a kept
// workbook and a meeting. Invented names and themes only. Each case runs rolled back.

export const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

/** The Monday of the workbook's week, and a meeting on its Tuesday evening (Paris). */
export const WEEK_START = '2099-03-02'
export const MEETING_START = new Date('2099-03-03T17:00:00Z')

/** One invented week: eight parts covering each kind the pre-fill knows. Titles are invented, in English. */
export const WEEK: WorkbookWeek = {
  start: WEEK_START,
  reading: 'LIVRE IMAGINAIRE 1-2',
  parts: [
    { number: 1, section: 'treasures', title: 'Gems sample', minutes: 10, kind: 'gems' },
    { number: 2, section: 'treasures', title: 'Treasures sample', minutes: 10, kind: 'talk' },
    { number: 3, section: 'treasures', title: 'Reading sample', minutes: 4, kind: 'bible-reading' },
    { number: 4, section: 'ministry', title: 'Demonstration sample', minutes: 3, kind: 'demonstration' },
    { number: 5, section: 'ministry', title: 'Student talk sample', minutes: 5, kind: 'student-talk' },
    { number: 6, section: 'living', title: 'Living sample', minutes: 15, kind: 'talk' },
    { number: 7, section: 'living', title: 'Living sample two', minutes: 10, kind: 'talk' },
    { number: 8, section: 'living', title: 'Study sample', minutes: 30, kind: 'congregation-bible-study' },
  ],
}

export interface WorkbookFixture {
  tx: TransactionClient
  congregationId: number
  actorId: number
  /** The id of a seeded (`key`) or a custom part type of the congregation. */
  preset(key: string): Promise<number>
  /** A member with a linked account (so a notice reaches them): the member's id and the account's. */
  person(firstname: string): Promise<{ memberId: number; accountId: number }>
  /** Keeps a workbook issue holding these weeks. */
  keepWorkbook(issue: string, weeks: WorkbookWeek[], unreadWeeks?: string[]): Promise<void>
  /** A midweek meeting with its programme (draft unless `status` says) and its items, in the order given. */
  meeting(args: {
    items: FixtureItem[]
    status?: 'draft' | 'published'
    startDate?: Date
    attendanceKind?: string
  }): Promise<{ eventId: number; programmeId: number; itemIds: number[] }>
}

class Rollback extends Error {}

/** Runs fn in a congregation of its own (scoped to it), then rolls everything back. */
export async function inWorkbookCongregation(fn: (fixture: WorkbookFixture) => Promise<void>): Promise<void> {
  try {
    await testDb.$transaction(async raw => {
      const tx = raw as unknown as TransactionClient
      const stamp = `workbook-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const actorId = (
        await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
      ).id
      const { seedDefaultTemplates } = await import('~/features/events/index.server')
      await seedDefaultTemplates(tx, congregationId, 'fr')
      const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting', congregationId } })
      // The seed proposes the workbook at creation; these cases start from a kind that does not, and the one that asks
      // to validate turns it on itself.
      await tx.eventTemplate.update({
        where: { id: kind.id },
        data: { attendanceKind: 'midweek', proposesWorkbook: false },
      })

      await fn({
        tx,
        congregationId,
        actorId,
        async preset(key) {
          const row = await tx.partPreset.findFirstOrThrow({ where: { congregationId, key } })
          return row.id
        },
        async person(firstname) {
          const member = await tx.member.create({ data: { firstname, lastname: 'TEST', congregationId } })
          const account = await tx.userAccount.create({
            data: { email: `${stamp}-${firstname}@test.com`, password: 'x', congregationId, memberId: member.id },
          })
          return { memberId: member.id, accountId: account.id }
        },
        async keepWorkbook(issue, weeks, unreadWeeks = []) {
          await tx.workbook.create({
            data: {
              congregationId,
              issue,
              language: 'fr',
              weeks: weeks as unknown as Prisma.InputJsonValue,
              unreadWeeks,
              uploadedById: actorId,
            },
          })
        },
        async meeting({ items, status = 'draft', startDate = MEETING_START, attendanceKind }) {
          if (attendanceKind != null) {
            await tx.eventTemplate.update({ where: { id: kind.id }, data: { attendanceKind } })
          }
          const written = await writeFixtureEvent(
            tx,
            congregationId,
            {
              name: 'Sample meeting',
              startDate,
              endDate: new Date(startDate.getTime() + 60 * 60 * 1000),
              templateId: kind.id,
              createdById: actorId,
            },
            { schedules: [{ kind: 'programme', status }], items },
          )
          return { eventId: written.eventId, programmeId: written.scheduleIds[0], itemIds: written.itemIds }
        },
      })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}
