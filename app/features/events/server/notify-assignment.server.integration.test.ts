import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { seedMeetingsInRooms } from '~/tests/helpers/rooms-fixture'

// A notice that fails never costs the action it follows, nor another person's notice (#712 review): Paul hands a
// published part to Marc, whose notice the database refuses. Paul's still-waiting « vous êtes assigné » is cancelled
// all the same, and the transaction goes on. The refusal is a trigger made inside the transaction, as the schema's
// owner (RLS is not what this tests), rolled back.

const owner = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 1, connectionTimeoutMillis: 5000 }),
})

const { seedDefaultTemplates, syncTemplateScheduleTemplates } = await import('~/features/events/index.server')
const { buildAssignmentContext, dispatchAssignmentDiffs, notifyAssignment, partAssignmentDiffs } = await import(
  './notify-assignment.server'
)
const { PROGRAMME_ASSIGNMENT_TYPE } = await import('./notifications.server')

class Rollback extends Error {}

afterAll(async () => {
  await owner.$disconnect()
})

interface Read {
  dispatched: 'resolved' | 'rejected'
  /** Paul's notices on the part, by status. */
  paul: string[]
  marc: number
  /** The transaction still answers after the refusal. */
  usable: boolean
}

async function run(): Promise<Read> {
  let out: Read | undefined
  try {
    await owner.$transaction(
      async raw => {
        const tx = raw as unknown as TransactionClient
        const stamp = `notice-fail-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        await seedDefaultTemplates(tx, congregationId, 'fr')
        const kind = await tx.eventTemplate.findFirstOrThrow({ where: { key: 'midweek-meeting', congregationId } })
        await syncTemplateScheduleTemplates(tx, kind.id, congregationId)
        const withAccount = async (firstname: string) => {
          const memberId = (await tx.member.create({ data: { firstname, lastname: 'TEST', congregationId } })).id
          const accountId = (
            await tx.userAccount.create({
              data: { email: `${firstname}-${stamp}@test.com`, password: 'x', congregationId, memberId },
            })
          ).id
          return { memberId, accountId }
        }
        const paul = await withAccount('Paul')
        const marc = await withAccount('Marc')
        const seeded = await seedMeetingsInRooms(
          tx,
          { kindId: kind.id, days: ['2099-03-04', '2099-03-11'], speakers: [null, null] },
          { congregationId, actorId },
        )
        const part = await tx.item.findFirstOrThrow({
          where: { eventId: seeded.rows, schedule: { kind: 'programme' } },
          include: { event: true },
        })
        await tx.schedule.updateMany({ where: { id: part.scheduleId as number }, data: { status: 'published' } })
        const ctx = buildAssignmentContext({
          event: part.event,
          assignmentName: part.name,
          entityType: 'Item',
          entityId: part.id,
          congregationId,
          actorId,
          locale: 'fr',
          timezone: 'Europe/Paris',
        })
        // Paul was given the part a moment ago: his notice still waits out its debounce.
        await notifyAssignment(tx, ctx, {
          type: PROGRAMME_ASSIGNMENT_TYPE.assigned,
          memberId: paul.memberId,
          role: 'speaker',
        })
        await tx.$executeRawUnsafe(`CREATE FUNCTION "refuse_marcs_notice"() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            IF NEW."recipientId" = ${String(marc.accountId)} THEN RAISE EXCEPTION 'refused'; END IF;
            RETURN NEW;
          END $$`)
        await tx.$executeRawUnsafe(`CREATE TRIGGER "refuse_marcs_notice" BEFORE INSERT ON "NotificationEvent"
          FOR EACH ROW EXECUTE FUNCTION "refuse_marcs_notice"()`)

        const dispatched = await dispatchAssignmentDiffs(
          tx,
          ctx,
          partAssignmentDiffs(
            { previousAssigneeId: paul.memberId, previousAssistantId: null },
            { assigneeId: marc.memberId, assistantId: null },
          ),
        ).then(
          () => 'resolved' as const,
          () => 'rejected' as const,
        )
        const usable = await tx.$queryRawUnsafe('SELECT 1').then(
          () => true,
          () => false,
        )
        const notices = usable
          ? await tx.notificationEvent.findMany({
              where: { congregationId, entityId: part.id },
              select: { recipientId: true, status: true },
            })
          : []
        out = {
          dispatched,
          paul: notices.filter(each => each.recipientId === paul.accountId).map(each => each.status),
          marc: notices.filter(each => each.recipientId === marc.accountId).length,
          usable,
        }
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  if (out == null) throw new Error('nothing read')
  return out
}

describe('dispatchAssignmentDiffs', () => {
  it('keeps one person’s notice when another’s fails, and leaves the transaction usable', async () => {
    expect(await run()).toEqual({ dispatched: 'resolved', paul: ['cancelled'], marc: 0, usable: true })
  })
})
