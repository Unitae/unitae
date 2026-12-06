import { PrismaPg } from '@prisma/adapter-pg'
import JsZip from 'jszip'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { asSystemContent } from '~/features/events/index.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { EntityIdMap } from './data-transfer.type'

// Who an event, a repetition or a kind's new events are for survives an archive round trip (2.36, spec D35, D62), and
// nothing private comes back public: a group, a role or a person that did not come back leaves its holder restricted
// (user, 2026-12-03). In one transaction, rolled back.

const logged = vi.hoisted(() => [] as { message: string; meta: unknown }[])
vi.mock('~/shared/infra/logger.server', () => ({
  default: { info: () => undefined, warn: () => undefined, error: () => undefined },
  createLogger: (name: string) => ({
    warn: (message: string, meta: unknown) => {
      if (name === 'import-audiences' || name === 'import-event-templates') logged.push({ message, meta })
    },
    info: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  }),
}))

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { buildExportSteps } = await import('./export-congregation.server')
const { importMembers, importPublisherGroups, importRoles } = await import('./import-congregation.server')
const { importMeetings } = await import('./import-meetings.server')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

beforeEach(() => {
  logged.length = 0
})

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]
type Lines = Record<string, Record<string, unknown>[]>

const AUDIENCE = {
  restricted: true,
  audience: {
    select: {
      group: { select: { name: true } },
      role: { select: { key: true } },
      member: { select: { lastname: true } },
    },
    orderBy: { id: 'asc' },
  },
} as const

type Read = {
  restricted: boolean
  audience: {
    group: { name: string } | null
    role: { key: string } | null
    member: { lastname: string | null } | null
  }[]
}

/** « oui · NORD, Pionniers, PETIT » : whether it is restricted, then who it is for. */
const said = (read: Read | null) =>
  read == null
    ? null
    : `${read.restricted ? 'restricted' : 'everyone'} · ${read.audience
        .map(each => each.group?.name ?? each.role?.key ?? each.member?.lastname)
        .sort()
        .join(', ')}`

const names = { group: '', role: '', person: 'PETIT' }

async function roundTrip(
  options: {
    /** Changes the exported congregation. */
    before?: (tx: Tx, congregationId: number) => Promise<void>
    /** Changes the archive before it is restored. */
    edit?: (lines: Lines) => void
    /** Prepares the restored congregation before the archive comes. */
    prepare?: (tx: Tx, congregationId: number) => Promise<void>
  } = {},
) {
  let out: Record<'event' | 'open' | 'rule' | 'kind', string | null> | undefined
  let touched: { followed: boolean; own: boolean } | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const db = tx as unknown as TransactionClient
        const stamp = `audiences-rt-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const scope = (id: number) => tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(id)}'`)
        const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
        await scope(congregationId)
        const lead = await tx.member.create({ data: { firstname: 'Lead', lastname: 'NORD', congregationId } })
        const person = await tx.member.create({
          data: { firstname: 'Luc', lastname: names.person, email: `${stamp}@test.com`, congregationId },
        })
        names.group = `Nord ${stamp}`
        names.role = `custom-${stamp}`
        const group = await tx.publisherGroup.create({
          data: { name: names.group, adress: '', responsibleId: lead.id, congregationId },
        })
        const role = await tx.role.create({ data: { key: names.role, name: 'Pionniers', congregationId } })
        const kind = await tx.eventTemplate.create({
          data: { name: 'Prédication', key: 'predication', restricted: true, congregationId },
        })
        const rule = await tx.recurrenceRule.create({
          data: {
            eventKindId: kind.id,
            weekDay: 0,
            startTime: '09:30',
            endTime: '11:00',
            validFrom: '2027-01-01',
            restricted: true,
            congregationId,
          },
        })
        const event = (day: string, restricted: boolean, linked = false) =>
          tx.event.create({
            data: {
              name: `Prédication ${day}`,
              startDate: new Date(`${day}T08:30:00Z`),
              endDate: new Date(`${day}T10:00:00Z`),
              templateId: kind.id,
              status: 'released',
              restricted,
              ...(linked ? { origin: 'job', recurrenceRuleId: rule.id, occurrenceDay: day } : {}),
              congregationId,
            },
          })
        const held = await event('2027-01-03', true)
        await event('2027-01-10', false)
        // Made by the repetition: one with its audience, one with an audience of its own.
        const followed = await event('2027-01-17', true, true)
        const own = await event('2027-01-24', true, true)
        // The job copies a repetition's audience as the system: the event stays untouched (asSystemContent).
        await asSystemContent(tx, () =>
          tx.eventAudience.create({ data: { eventId: followed.id, groupId: group.id, congregationId } }),
        )
        await tx.eventAudience.createMany({
          data: [
            { eventKindId: kind.id, roleId: role.id, congregationId },
            { recurrenceRuleId: rule.id, groupId: group.id, congregationId },
            { eventId: held.id, groupId: group.id, congregationId },
            { eventId: held.id, roleId: role.id, congregationId },
            { eventId: held.id, memberId: person.id, congregationId },
            { eventId: own.id, groupId: group.id, congregationId },
            { eventId: own.id, memberId: person.id, congregationId },
          ],
        })

        await options.before?.(tx, congregationId)

        const lines: Lines = {}
        for (const step of buildExportSteps(db, congregationId, { includeFiles: false, includeAuditLogs: false })) {
          // As the job writes it: what JSON leaves out is gone.
          lines[step.name] = JSON.parse(JSON.stringify(await step.export()))
        }
        options.edit?.(lines)
        const archive = new JsZip()
        const data = archive.folder('data')
        if (data == null) throw new Error('no data folder')
        for (const [name, rows] of Object.entries(lines)) {
          data.file(`${name}.ndjson`, rows.map(line => JSON.stringify(line)).join('\n'))
        }

        const targetId = (
          await tx.congregation.create({ data: { name: `${stamp}-t`, slug: `${stamp}-t`, active: true } })
        ).id
        await scope(targetId)
        await options.prepare?.(tx, targetId)
        const idMap = new EntityIdMap()
        await importRoles(archive, db, idMap, targetId)
        await importMembers(archive, db, idMap, targetId)
        await importPublisherGroups(archive, db, idMap, targetId)
        await importMeetings(archive, db, idMap, targetId, async () => undefined)

        const where = { congregationId: targetId }
        out = {
          event: said(
            await tx.event.findFirst({ where: { ...where, name: 'Prédication 2027-01-03' }, select: AUDIENCE }),
          ),
          open: said(
            await tx.event.findFirst({ where: { ...where, name: 'Prédication 2027-01-10' }, select: AUDIENCE }),
          ),
          rule: said(await tx.recurrenceRule.findFirst({ where: { ...where, weekDay: 0 }, select: AUDIENCE })),
          kind: said(await tx.eventTemplate.findFirst({ where: { ...where, key: 'predication' }, select: AUDIENCE })),
        }
        const isTouched = async (day: string) =>
          (await tx.event.findFirstOrThrow({ where: { ...where, name: `Prédication ${day}` } })).contentChangedAt !=
          null
        touched = { followed: await isTouched('2027-01-17'), own: await isTouched('2027-01-24') }
        throw new Rollback()
      },
      { timeout: 60_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  if (out == null || touched == null) throw new Error('nothing read back')
  marks = touched
  return out
}

/** Whether the last round trip left each of the repetition's two events marked as changed by a person. */
let marks: { followed: boolean; own: boolean }

const none = 'everyone · '
const restrictedToNobody = 'restricted · '

/** The archive as a 2.35 one: it has no file of audiences. */
const older = (lines: Lines) => {
  delete lines['event-audiences']
}

describe('audiences through an archive', () => {
  it('come back on the event, the repetition and the kind, an event for everyone staying so', async () => {
    const read = await roundTrip()
    expect(read).toEqual({
      event: `restricted · ${[names.group, names.person, names.role].sort().join(', ')}`,
      open: none,
      rule: `restricted · ${names.group}`,
      kind: `restricted · ${names.role}`,
    })
    expect(logged).toEqual([])
  })

  // An untouched event follows its repetition (spec §5.1a): restoring the audience it got from it is no person's change.
  it('leave an event with its repetition’s audience untouched, and mark one with its own', async () => {
    await roundTrip()
    expect(marks).toEqual({ followed: false, own: true })
  })

  it('stay private when nobody they name came back, and say which', async () => {
    const read = await roundTrip({
      edit: lines => {
        // A person, a group and a role the archive does not carry.
        const gone = (ids: unknown) => (ids as number[]).map(() => 999_999)
        lines['event-audiences'] = lines['event-audiences'].map(line => ({
          ...line,
          groups: gone(line.groups),
          roles: gone(line.roles),
          members: gone(line.members),
        }))
      },
    })
    expect(read).toEqual({
      event: restrictedToNobody,
      open: none,
      rule: restrictedToNobody,
      kind: restrictedToNobody,
    })
    expect(logged).toHaveLength(1)
    expect(logged[0].message).toContain('5 audience(s)')
  })

  it('restore an older archive for everyone, as it said nothing', async () => {
    const read = await roundTrip({ edit: older })
    expect(read).toEqual({ event: none, open: none, rule: none, kind: none })
    expect(logged).toEqual([])
  })

  it('leave an existing kind’s own audience as it is, the archive being older', async () => {
    const read = await roundTrip({
      edit: older,
      prepare: async (tx, congregationId) => {
        const kind = await tx.eventTemplate.create({
          data: { name: 'Prédication', key: 'predication', restricted: true, congregationId },
        })
        const role = await tx.role.create({ data: { key: 'here', congregationId } })
        await tx.eventAudience.create({ data: { eventKindId: kind.id, roleId: role.id, congregationId } })
      },
    })
    expect(read.kind).toBe('restricted · here')
  })

  // Nothing private becomes public by a restore (D80): only « Pour qui » opens it.
  it('leave an existing kind’s own audience as it is, the archive’s being for everyone', async () => {
    const read = await roundTrip({
      before: async (tx, congregationId) => {
        await tx.eventAudience.deleteMany({ where: { congregationId, eventKindId: { not: null } } })
        await tx.eventTemplate.updateMany({ where: { congregationId }, data: { restricted: false } })
      },
      prepare: async (tx, congregationId) => {
        const kind = await tx.eventTemplate.create({
          data: { name: 'Prédication', key: 'predication', restricted: true, congregationId },
        })
        const role = await tx.role.create({ data: { key: 'here', congregationId } })
        await tx.eventAudience.create({ data: { eventKindId: kind.id, roleId: role.id, congregationId } })
      },
    })
    expect(read.kind).toBe('restricted · here')
  })

  it('replace an existing kind’s own audience with the archive’s', async () => {
    const read = await roundTrip({
      prepare: async (tx, congregationId) => {
        const kind = await tx.eventTemplate.create({
          data: { name: 'Prédication', key: 'predication', restricted: true, congregationId },
        })
        const role = await tx.role.create({ data: { key: 'here', congregationId } })
        await tx.eventAudience.create({ data: { eventKindId: kind.id, roleId: role.id, congregationId } })
      },
    })
    expect(read.kind).toBe(`restricted · ${names.role}`)
  })

  // Its counts feed the averages: for the whole congregation, so no default (the database refuses it, and one refused
  // row would undo the whole restore). Its events keep theirs: nothing private comes back public.
  it.each(['midweek', 'weekend'])(
    'drop the default of a kind the archive counts « %s », its events staying private',
    async counted => {
      const read = await roundTrip({
        edit: lines => {
          lines['programme-templates'] = lines['programme-templates'].map(line => ({
            ...line,
            attendanceKind: counted,
          }))
        },
      })
      expect(read.kind).toBe(none)
      expect(read.event).toContain('restricted · ')
      expect(read.rule).toBe(`restricted · ${names.group}`)
      expect(logged).toHaveLength(1)
    },
  )

  it('drop an existing kind’s default once an older archive counts it « midweek »', async () => {
    const read = await roundTrip({
      edit: lines => {
        older(lines)
        lines['programme-templates'] = lines['programme-templates'].map(line => ({
          ...line,
          attendanceKind: 'midweek',
        }))
      },
      prepare: async (tx, congregationId) => {
        const kind = await tx.eventTemplate.create({
          data: { name: 'Prédication', key: 'predication', restricted: true, congregationId },
        })
        const role = await tx.role.create({ data: { key: 'here', congregationId } })
        await tx.eventAudience.create({ data: { eventKindId: kind.id, roleId: role.id, congregationId } })
      },
    })
    expect(read.kind).toBe(none)
    expect(logged).toHaveLength(1)
  })

  it('carry an event whose audience is all gone as it is: private, for nobody', async () => {
    const read = await roundTrip({
      before: async (tx, congregationId) => {
        await tx.eventAudience.deleteMany({ where: { congregationId, eventId: { not: null } } })
      },
    })
    expect(read.event).toBe(restrictedToNobody)
    expect(logged).toEqual([])
  })

  // A hand-edited or damaged archive: a line still makes its event private, and what the database would refuse is left
  // out rather than undoing the restore.
  it('keep an event private on a damaged line, and leave out one naming nothing, two or something gone', async () => {
    const read = await roundTrip({
      edit: lines => {
        const line = lines['event-audiences'].find(each => each.eventId != null)
        if (line == null) throw new Error('no line for the event')
        lines['event-audiences'] = [
          line,
          // Twice the same.
          { ...line },
          { ...line, recurrenceRuleId: lines['recurrence-rules'][0].id },
          { groups: [], roles: [], members: [] },
          { ...line, eventId: 'x' },
          { ...line, eventId: 999_999 },
          { ...line, groups: 'tous', roles: ['x', null] },
        ]
      },
    })
    expect(read.event).toBe(`restricted · ${[names.group, names.person, names.role].sort().join(', ')}`)
    expect(read.rule).toBe(none)
    expect(logged).toHaveLength(1)
    expect(logged[0].message).toContain('5 audience(s)')
  })

  it('make private what a line names, even when it lists nothing that can be read', async () => {
    const read = await roundTrip({
      edit: lines => {
        lines['event-audiences'] = lines['event-audiences'].flatMap(line =>
          line.eventId == null ? [] : [{ eventId: line.eventId }],
        )
      },
    })
    expect(read).toEqual({ event: restrictedToNobody, open: none, rule: none, kind: none })
  })
})
