import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { writeFixtureEvent } from '~/tests/helpers/fixture-schedules'

vi.mock('~/shared/domain/audit.server', async importOriginal => ({
  ...(await importOriginal<typeof import('~/shared/domain/audit.server')>()),
  audit: vi.fn(),
}))

// The two writes a mocked client cannot vouch for: deleting a speaker frees his planned talks through a filter on the
// event's date and anonymises the row; a list update moves, retires and creates speakers in one transaction. Both under
// the runtime role, so row-level security applies.

const adapter = new PrismaPg({
  connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
  max: 3,
  connectionTimeoutMillis: 5000,
})
const testDb = new PrismaClient({ adapter })

type Tx = Parameters<Parameters<typeof testDb.$transaction>[0]>[0]

function withScope<T>(congregationId: number, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return testDb.$transaction(async tx => {
    await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
    return fn(tx)
  })
}

const { createExternalSpeaker, deleteExternalSpeaker, retireExternalSpeaker, updateExternalSpeaker } = await import(
  './external-speakers.server'
)
const { applySpeakerListUpdate } = await import('./apply-speaker-list-update.server')
const { listSpeakerDirectory } = await import('./external-speakers.queries')
const { updateSpeakerCongregation } = await import('./speaker-congregations.server')

const ts = Date.now()
let congregationId: number
let bagnolet: number
let pantin: number
let paul: number
let olivier: number
let pastPart: number
let futurePart: number

beforeAll(async () => {
  congregationId = (
    await testDb.congregation.create({ data: { name: `Speakers ${ts}`, slug: `speakers-${ts}`, active: true } })
  ).id
  await withScope(congregationId, async tx => {
    const author = await tx.userAccount.create({
      data: { email: `speakers-${ts}@test.com`, password: 'hashed', active: true, congregationId },
    })
    const template = await tx.eventTemplate.create({ data: { name: 'Week-end', key: `weekend-${ts}`, congregationId } })
    const congregation = (name: string) =>
      tx.speakerCongregation.create({ data: { name, nameNormalized: name.toLowerCase(), congregationId } })
    bagnolet = (await congregation('Bagnolet')).id
    pantin = (await congregation('Pantin')).id
    const speaker = (name: string, speakerCongregationId: number) =>
      tx.externalSpeaker.create({ data: { name, speakerCongregationId, phone: '06 00 00 00 00', congregationId } })
    paul = (await speaker('Paul LEROY', bagnolet)).id
    olivier = (await speaker('Olivier LAMBERT', pantin)).id
    // A talk of the speaker's, in a programme schedule of the meeting (its item is what the app hands out).
    const part = async (day: Date) => {
      const written = await writeFixtureEvent(
        tx as never,
        congregationId,
        { name: 'Réunion', templateId: template.id, startDate: day, endDate: day, createdById: author.id },
        { schedules: [{ kind: 'programme' }], items: [{ name: 'Discours', externalSpeakerId: paul }] },
      )
      return written.itemIds[0]
    }
    const day = 24 * 60 * 60 * 1000
    pastPart = await part(new Date(Date.now() - 60 * day))
    futurePart = await part(new Date(Date.now() + 30 * day))
  })
})

afterAll(async () => {
  if (congregationId) {
    await withScope(congregationId, async tx => {
      await tx.item.deleteMany({})
      await tx.event.deleteMany({})
      await tx.externalSpeaker.deleteMany({})
      await tx.speakerCongregation.deleteMany({})
      await tx.eventTemplate.deleteMany({})
      await tx.userAccount.deleteMany({})
    })
    await testDb.congregation.deleteMany({ where: { id: congregationId } })
  }
  await testDb.$disconnect()
})

describe('applySpeakerListUpdate', () => {
  it('moves a speaker in, creates a new one and saves the list’s date, all in one transaction', async () => {
    const fields = (name: string) => ({ name, phone: '06 11 11 11 11', phone2: '', email: '', email2: '', talks: [12] })
    const result = await withScope(congregationId, tx =>
      applySpeakerListUpdate(tx, congregationId, 1, {
        speakerCongregationId: bagnolet,
        listDate: new Date('2026-11-03T00:00:00Z'),
        contacts: {
          responsibleName: 'Paul LEROY',
          responsiblePhone: '',
          responsibleEmail: '',
          coordinatorName: 'Alain BRUNET',
          coordinatorPhone: '',
          coordinatorEmail: '',
        },
        rows: [
          { kind: 'move', speakerId: olivier, fields: fields('Olivier LAMBERT') },
          { kind: 'create', fields: fields('Arnaud PICARD') },
        ],
        file: null,
      }),
    )
    expect(result).toMatchObject({ created: 1, moved: 1 })

    const after = await withScope(congregationId, async tx => ({
      speakers: await tx.externalSpeaker.findMany({
        where: { speakerCongregationId: bagnolet },
        select: { name: true, talks: true },
        orderBy: { name: 'asc' },
      }),
      congregation: await tx.speakerCongregation.findFirst({ where: { id: bagnolet } }),
    }))
    expect(after.speakers.map(s => s.name)).toEqual(['Arnaud PICARD', 'Olivier LAMBERT', 'Paul LEROY'])
    expect(after.speakers.find(s => s.name === 'Olivier LAMBERT')).toMatchObject({
      talks: [12],
    })
    expect(after.congregation).toMatchObject({
      coordinatorName: 'Alain BRUNET',
      listDate: new Date('2026-11-03T00:00:00Z'),
    })
  })
})

describe('deleteExternalSpeaker', () => {
  it('frees the planned talk, keeps the past one, and erases the speaker’s name and contact', async () => {
    await withScope(congregationId, tx => retireExternalSpeaker(tx, paul, congregationId, 1))
    const result = await withScope(congregationId, tx => deleteExternalSpeaker(tx, paul, congregationId, 1))

    expect(result).toEqual({ freedParts: 1, pastParts: 1 })
    const after = await withScope(congregationId, async tx => ({
      // Who gives a part's talk is on its room row.
      past: await tx.itemRoom.findFirst({ where: { itemId: pastPart }, select: { externalSpeakerId: true } }),
      future: await tx.itemRoom.findFirst({ where: { itemId: futurePart }, select: { externalSpeakerId: true } }),
      speaker: await tx.externalSpeaker.findFirst({
        where: { id: paul },
        select: { name: true, phone: true, anonymizedAt: true, speakerCongregationId: true },
      }),
    }))
    expect(after.past?.externalSpeakerId).toBe(paul)
    expect(after.future?.externalSpeakerId).toBeNull()
    expect(after.speaker).toMatchObject({ name: '', phone: null, speakerCongregationId: bagnolet })
    expect(after.speaker?.anonymizedAt).toBeInstanceOf(Date)
  })
})

describe('the speakers’ congregation text column', () => {
  // The text is what an older server left behind. Each row is seeded with a sentinel, so a write that overwrites it shows.
  const LEGACY = 'Texte d’origine'
  const noContacts = {
    responsibleName: '',
    responsiblePhone: '',
    responsibleEmail: '',
    coordinatorName: '',
    coordinatorPhone: '',
    coordinatorEmail: '',
  }
  const input = (name: string, speakerCongregationId: number | null) => ({
    name,
    speakerCongregationId,
    phone: '',
    phone2: '',
    email: '',
    email2: '',
    talks: [],
    notes: '',
  })
  const fields = (name: string) => ({ name, phone: '', phone2: '', email: '', email2: '', talks: [] })
  let lyon: number
  let marc: number
  let jean: number
  let helene: number

  beforeAll(async () => {
    await withScope(congregationId, async tx => {
      lyon = (await tx.speakerCongregation.create({ data: { name: 'Lyon', nameNormalized: 'lyon', congregationId } }))
        .id
      const seed = (name: string, speakerCongregationId: number | null, congregationName: string) =>
        tx.externalSpeaker.create({ data: { name, speakerCongregationId, congregationName, congregationId } })
      marc = (await seed('Marc ROUX', lyon, LEGACY)).id
      jean = (await seed('Jean MARTIN', lyon, LEGACY)).id
      helene = (await seed('Hélène NOEL', null, 'Noisy')).id
    })
  })

  const textOf = (id: number) =>
    withScope(congregationId, tx =>
      tx.externalSpeaker.findFirst({ where: { id }, select: { congregationName: true } }),
    ).then(row => row?.congregationName)

  it('is not written when a speaker joins a congregation', async () => {
    const created = await withScope(congregationId, tx =>
      createExternalSpeaker(tx, congregationId, 1, input('Sophie ARNAUD', lyon)),
    )
    expect(created).toMatchObject({ speakerCongregationId: lyon, congregationName: '' })
  })

  it('is left as it was when a linked speaker is updated', async () => {
    await withScope(congregationId, tx => updateExternalSpeaker(tx, marc, congregationId, 1, input('Marc ROUX', lyon)))
    expect(await textOf(marc)).toBe(LEGACY)
  })

  it('is left as it was when a received list is applied', async () => {
    await withScope(congregationId, tx =>
      applySpeakerListUpdate(tx, congregationId, 1, {
        speakerCongregationId: lyon,
        listDate: null,
        contacts: noContacts,
        rows: [
          { kind: 'update', speakerId: marc, fields: fields('Marc ROUX') },
          { kind: 'create', fields: fields('Léa FABRE') },
        ],
        file: null,
      }),
    )
    expect(await textOf(marc)).toBe(LEGACY)
    const lea = await withScope(congregationId, tx =>
      tx.externalSpeaker.findFirst({ where: { name: 'Léa FABRE' }, select: { congregationName: true } }),
    )
    expect(lea?.congregationName).toBe('')
  })

  it('is left as it was when the congregation is renamed', async () => {
    await withScope(congregationId, tx =>
      updateSpeakerCongregation(tx, lyon, congregationId, 1, { ...noContacts, name: 'Lyon Centre', notes: '' }),
    )
    expect(await textOf(marc)).toBe(LEGACY)
  })

  it('is kept for a legacy speaker who has no congregation when he is edited', async () => {
    await withScope(congregationId, tx =>
      updateExternalSpeaker(tx, helene, congregationId, 1, input('Hélène NOEL', null)),
    )
    expect(await textOf(helene)).toBe('Noisy')
  })

  it('is cleared when a speaker is taken out of its congregation', async () => {
    await withScope(congregationId, tx =>
      updateExternalSpeaker(tx, jean, congregationId, 1, input('Jean MARTIN', null)),
    )
    expect(await textOf(jean)).toBe('')
  })

  it('is shown for a legacy speaker, while a linked speaker shows its congregation, not the text', async () => {
    const legacy = await withScope(congregationId, tx =>
      tx.externalSpeaker.create({ data: { name: 'Yann LE GALL', congregationName: 'Pantin', congregationId } }),
    )
    const directory = await withScope(congregationId, tx =>
      listSpeakerDirectory(tx, congregationId, { prepares: true }),
    )
    expect(directory.speakers.find(s => s.id === legacy.id)).toMatchObject({ legacyCongregationName: 'Pantin' })
    expect(directory.speakers.find(s => s.id === marc)).toMatchObject({
      speakerCongregationId: lyon,
      legacyCongregationName: null,
    })
  })
})
