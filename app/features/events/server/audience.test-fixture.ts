import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '~/database/generated/client'
import { type Audience, FOR_EVERYONE } from '~/features/events/model/audience'
import type { TransactionClient } from '~/shared/infra/db.server'

// The congregation the audiences' tests run in: a kind counted nowhere with a repetition and a job-made event, two
// groups, two roles, three people, and a group, a role and a person of another congregation. Rolled back.

export const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

class Rollback extends Error {}

export interface AudienceFixture {
  db: TransactionClient
  congregationId: number
  actorId: number
  kindId: number
  ruleId: number
  eventId: number
  groups: [number, number]
  roles: [number, number]
  members: [number, number, number]
  foreign: { groupId: number; roleId: number; memberId: number }
  some: (lists: Partial<Audience>) => Audience
  touched: (eventId: number) => Promise<boolean>
}

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

async function people(tx: Tx, congregationId: number, stamp: string) {
  const member = (name: string) =>
    tx.member.create({ data: { firstname: name, lastname: stamp, congregationId } }).then(created => created.id)
  const members: [number, number, number] = [await member('A'), await member('B'), await member('C')]
  const group = async (name: string, responsibleId: number) =>
    (await tx.publisherGroup.create({ data: { name, adress: '', responsibleId, congregationId } })).id
  const role = async (key: string) => (await tx.role.create({ data: { key: `${key}-${stamp}`, congregationId } })).id
  return {
    members,
    groups: [await group('Nord', members[0]), await group('Sud', members[1])] as [number, number],
    roles: [await role('a'), await role('b')] as [number, number],
  }
}

/** Runs `fn` in a congregation of its own; answers what it answers. */
export async function inAudienceCongregation<T>(fn: (fixture: AudienceFixture) => Promise<T>): Promise<T> {
  let result: T | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const stamp = `audience-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const scope = (id: number) => tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(id)}'`)
        const congregation = async (slug: string) =>
          (
            await tx.congregation.create({
              data: { name: slug, slug, active: true, timezone: 'Europe/Paris', locale: 'fr' },
            })
          ).id
        const otherId = await congregation(`${stamp}-o`)
        const other = await people(tx, otherId, `${stamp}-o`)
        const congregationId = await congregation(stamp)
        await scope(congregationId)
        const own = await people(tx, congregationId, stamp)
        const actorId = (
          await tx.userAccount.create({ data: { email: `${stamp}@test.com`, password: 'x', congregationId } })
        ).id
        const kindId = (await tx.eventTemplate.create({ data: { name: 'Field service', key: stamp, congregationId } }))
          .id
        const ruleId = (
          await tx.recurrenceRule.create({
            data: {
              eventKindId: kindId,
              weekDay: 0,
              startTime: '09:30',
              endTime: '11:00',
              validFrom: '2027-01-01',
              congregationId,
            },
          })
        ).id
        const eventId = (
          await tx.event.create({
            data: {
              name: 'Field service',
              startDate: new Date('2027-01-03T08:30:00Z'),
              endDate: new Date('2027-01-03T10:00:00Z'),
              templateId: kindId,
              origin: 'job',
              recurrenceRuleId: ruleId,
              occurrenceDay: '2027-01-03',
              congregationId,
            },
          })
        ).id
        result = await fn({
          db: tx as unknown as TransactionClient,
          congregationId,
          actorId,
          kindId,
          ruleId,
          eventId,
          ...own,
          foreign: { groupId: other.groups[0], roleId: other.roles[0], memberId: other.members[0] },
          some: lists => ({ ...FOR_EVERYONE, restricted: true, ...lists }),
          touched: async id =>
            (await tx.event.findFirstOrThrow({ where: { id }, select: { contentChangedAt: true } })).contentChangedAt !=
            null,
        })
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return result as T
}

export const disconnectAudiences = () => testDb.$disconnect()
