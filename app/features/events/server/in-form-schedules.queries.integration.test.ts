import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import type { TransactionClient } from '~/shared/infra/db.server'
import { Permission } from '~/shared/types/permission'

// Which of an event's schedules « Modifier la réunion » fills in place (D59): the duties schedules made from a
// template its kind marks « Dans le formulaire », that the reader may fill (D45: never a draft they may not see).
// Against the database, in a congregation of its own, rolled back.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

const { inFormSchedules, kindFillsInForm } = await import('./in-form-schedules.queries')

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

type Can = (permission: Permission) => boolean
const nothing: Can = () => false
const assigns: Can = permission => permission === Permission.CanAssignProgramParts

interface Fixture {
  db: TransactionClient
  congregationId: number
  event: { id: number; templateId: number }
  /** Schedules of the event: from an in-form duties template, from one not in form, from the in-form one of another kind. */
  ids: { inForm: number; notInForm: number; foreign: number; programme: number }
  otherKind: number
  /** An account holding the in-form template's responsible role, one holding the other's, one the kind's (D54). */
  inFormLead: number
  otherLead: number
  kindLead: number
}

async function inCongregation(fn: (fixture: Fixture) => Promise<void>) {
  try {
    await testDb.$transaction(async tx => {
      const stamp = `in-form-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
      const congregationId = (await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true } })).id
      await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
      const db = tx as unknown as TransactionClient
      const role = async (key: string) =>
        (await tx.role.create({ data: { key: `${key}-${stamp}`, name: key, congregationId } })).id
      const account = async (name: string, roleId: number) => {
        const { id } = await tx.userAccount.create({
          data: { email: `${name}-${stamp}@test.com`, password: 'x', congregationId },
        })
        await tx.userRoleAssignment.create({ data: { userId: id, roleId, congregationId } })
        return id
      }
      const kind = async (name: string) =>
        (await tx.eventTemplate.create({ data: { name, key: `${name}-${stamp}`, congregationId } })).id
      const template = async (name: string, kindOf: 'programme' | 'duty', responsibleRoleId: number | null) =>
        (await tx.scheduleTemplate.create({ data: { name, kind: kindOf, responsibleRoleId, congregationId } })).id
      const leadRole = await role('conducteurs')
      const otherRole = await role('nettoyage')
      const kindRole = await role('predication')
      const kindId = await kind('Prédication')
      await tx.eventTemplate.update({ where: { id: kindId }, data: { responsibleRoleId: kindRole } })
      const otherKind = await kind('Autre')
      const conductors = await template('Conducteurs', 'duty', leadRole)
      const cleaning = await template('Nettoyage', 'duty', otherRole)
      const reunion = await template('Réunion', 'programme', null)
      const link = (eventKindId: number, scheduleTemplateId: number, inForm: boolean, order: number) =>
        tx.eventKindScheduleTemplate.create({
          data: { eventKindId, scheduleTemplateId, inForm, order, congregationId },
        })
      await link(kindId, conductors, true, 0)
      await link(kindId, cleaning, false, 1)
      // Planted: a programme marked in form, which the settings refuse (D38). Its schedule is never filled in the form.
      await link(kindId, reunion, true, 2)
      // In form for another kind only: this event's kind doesn't mark it.
      const visio = await template('Visio', 'duty', leadRole)
      await link(otherKind, visio, true, 0)
      const day = new Date('2027-03-03T09:30:00Z')
      const event = await tx.event.create({
        data: { name: 'Prédication', startDate: day, endDate: day, templateId: kindId, congregationId },
      })
      const schedule = async (scheduleTemplateId: number, kindOf: 'programme' | 'duty', name: string) =>
        (
          await tx.schedule.create({
            data: { eventId: event.id, scheduleTemplateId, kind: kindOf, name, congregationId },
          })
        ).id
      const ids = {
        inForm: await schedule(conductors, 'duty', 'Conducteurs'),
        notInForm: await schedule(cleaning, 'duty', 'Nettoyage'),
        foreign: await schedule(visio, 'duty', 'Visio'),
        programme: await schedule(reunion, 'programme', 'Réunion'),
      }
      await fn({
        db,
        congregationId,
        event: { id: event.id, templateId: kindId },
        ids,
        otherKind: await kind('Sans'),
        inFormLead: await account('lead', leadRole),
        otherLead: await account('other', otherRole),
        kindLead: await account('kind', kindRole),
      })
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

describe('inFormSchedules', () => {
  it('names the event’s duties schedules from a template its kind marks in form, for whoever fills every schedule', async () => {
    await inCongregation(async ({ db, congregationId, event, ids, otherLead }) => {
      expect((await inFormSchedules(db, assigns, otherLead, event, congregationId)).map(each => each.id)).toEqual([
        ids.inForm,
      ])
    })
  })

  it('gives a schedule template’s responsible their own in-form schedule only, never another’s (D45)', async () => {
    await inCongregation(async ({ db, congregationId, event, ids, inFormLead, otherLead, kindLead }) => {
      expect((await inFormSchedules(db, nothing, inFormLead, event, congregationId)).map(each => each.id)).toEqual([
        ids.inForm,
      ])
      expect((await inFormSchedules(db, nothing, otherLead, event, congregationId)).map(each => each.id)).toEqual([])
      // The kind's responsible changes the event, not its schedules: none to fill in the form.
      expect((await inFormSchedules(db, nothing, kindLead, event, congregationId)).map(each => each.id)).toEqual([])
    })
  })

  it('titles a schedule of no name with its template’s name', async () => {
    await inCongregation(async ({ db, congregationId, event, ids, otherLead }) => {
      // A name or a key, never neither (Schedule_label_check): the catalogue's key, as an unnamed schedule has.
      await db.schedule.update({ where: { id: ids.inForm }, data: { name: null, key: 'services' } })
      expect(await inFormSchedules(db, assigns, otherLead, event, congregationId)).toEqual([
        { id: ids.inForm, name: 'Conducteurs' },
      ])
    })
  })

  it('names none for an event with no kind', async () => {
    await inCongregation(async ({ db, congregationId, event }) => {
      expect(
        (await inFormSchedules(db, assigns, 0, { id: event.id, templateId: null }, congregationId)).map(
          each => each.id,
        ),
      ).toEqual([])
    })
  })

  // « Créer un nouvel évènement » lands on « Modifier la réunion » when its kind fills a schedule there (D59).
  it('says whether a kind fills some schedule in the event form', async () => {
    await inCongregation(async ({ db, congregationId, event, otherKind }) => {
      // A kind using a duties template out of the form, and a programme one, fills nothing there.
      for (const name of ['Nettoyage', 'Réunion']) {
        const template = await db.scheduleTemplate.findFirstOrThrow({ where: { name } })
        await db.eventKindScheduleTemplate.create({
          data: { eventKindId: otherKind, scheduleTemplateId: template.id, inForm: name === 'Réunion', congregationId },
        })
      }
      expect(await kindFillsInForm(db, event.templateId, congregationId)).toBe(true)
      expect(await kindFillsInForm(db, otherKind, congregationId)).toBe(false)
    })
  })
})
