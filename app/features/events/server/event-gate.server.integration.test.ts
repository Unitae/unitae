import { PrismaPg } from '@prisma/adapter-pg'
import { RouterContextProvider } from 'react-router'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { currentAccountContext, permissionsContext } from '~/shared/auth/route-context.server'
import { Permission } from '~/shared/types/permission'
import { eventGate } from './event-gate.server'

// Every address under an event's refuses a reader it is not for as it refuses one that does not exist (D35): its page, its
// slip, what its pickers read and every action, in one place. Committed rows: the gate reads in a transaction of its own.

const testDb = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DB_URL, max: 3, connectionTimeoutMillis: 5000 }),
})

const stamp = `event-gate-${process.pid}-${Date.now()}`
let congregationId: number
let restricted: number
let open: number
let account: { id: number; memberId: number | null }

beforeAll(async () => {
  congregationId = (await testDb.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
  const event = (isRestricted: boolean) =>
    testDb.event
      .create({
        data: {
          name: 'Prédication',
          startDate: new Date('2027-01-03T08:30:00Z'),
          endDate: new Date('2027-01-03T10:00:00Z'),
          status: 'released',
          restricted: isRestricted,
          congregationId,
        },
      })
      .then(created => created.id)
  restricted = await event(true)
  open = await event(false)
  const member = await testDb.member.create({ data: { firstname: 'Luc', lastname: 'Petit', congregationId } })
  const user = await testDb.userAccount.create({
    data: { email: `${stamp}@test.com`, password: 'x', memberId: member.id, congregationId },
  })
  account = { id: user.id, memberId: member.id }
})

afterAll(async () => {
  await testDb.eventAudience.deleteMany({ where: { congregationId } })
  await testDb.event.deleteMany({ where: { congregationId } })
  await testDb.userAccount.deleteMany({ where: { congregationId } })
  await testDb.member.deleteMany({ where: { congregationId } })
  await testDb.congregation.delete({ where: { id: congregationId } })
  await testDb.$disconnect()
})

/** Where the gate sends the reader, or null when it lets them through. */
async function refusal(eventId: string, rights: Permission[] = []): Promise<string | null> {
  const context = new RouterContextProvider()
  context.set(currentAccountContext, { ...account, congregationId } as never)
  context.set(permissionsContext, new Set(rights))
  try {
    await eventGate({ context, params: { eventId } })
    return null
  } catch (thrown) {
    if (thrown instanceof Response) return thrown.headers.get('Location')
    throw thrown
  }
}

describe('eventGate', () => {
  it('lets a reader through to an event that is for them, or for everyone', async () => {
    expect(await refusal(String(open))).toBeNull()
    await testDb.eventAudience.create({
      data: { eventId: restricted, memberId: account.memberId, congregationId },
    })
    expect(await refusal(String(restricted))).toBeNull()
    await testDb.eventAudience.deleteMany({ where: { congregationId } })
  })

  it('refuses one that is not for them exactly as one that does not exist', async () => {
    expect(await refusal(String(restricted))).toBe('/programs')
    expect(await refusal('999999999')).toBe('/programs')
    expect(await refusal('x')).toBe('/programs')
  })

  it.each([Permission.CanManagePrograms, Permission.CanAssignProgramParts, Permission.CanPublishPrograms])(
    'lets whoever prepares the programmes through: %s',
    async right => {
      expect(await refusal(String(restricted), [right])).toBeNull()
    },
  )

  it('refuses whoever may only read the programmes', async () => {
    expect(await refusal(String(restricted), [Permission.CanViewPrograms])).toBe('/programs')
  })
})
