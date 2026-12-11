import { describe, expect, it, vi } from 'vitest'
import { PartPresetKey } from '~/features/events/model/part-preset.type'
import { withItemMock } from '~/tests/helpers/item-mock'
import { getPersonalAssignments } from './personal-assignments.server'

function makeDb(rows: {
  parts?: unknown[]
  serviceParts?: unknown[]
  daysOff?: unknown[]
  memberId?: number
  timezone?: string
}) {
  // Mirror the new id-resolution: getPersonalAssignments looks up the linked
  // member id from the UserAccount before issuing member-bound queries.
  return withItemMock({
    userAccount: { findUnique: vi.fn().mockResolvedValue({ memberId: rows.memberId ?? 42 }) },
    congregation: { findUnique: vi.fn().mockResolvedValue({ timezone: rows.timezone ?? 'Europe/Paris' }) },
    programmeItems: { findMany: vi.fn().mockResolvedValue(rows.parts ?? []) },
    dutyItems: { findMany: vi.fn().mockResolvedValue(rows.serviceParts ?? []) },
    absence: { findMany: vi.fn().mockResolvedValue(rows.daysOff ?? []) },
    // Who the reader is, for the private events of their audiences: none here, the integration test owns them.
    role: { findMany: vi.fn().mockResolvedValue([]) },
    member: { findFirst: vi.fn().mockResolvedValue(null) },
    event: { findMany: vi.fn().mockResolvedValue([]) },
  }) as never
}

describe('getPersonalAssignments', () => {
  const since = new Date('2026-02-01T00:00:00Z')

  it('queries each source with the user id and time horizon', async () => {
    const db = makeDb({})
    await getPersonalAssignments(db, 42, 7, since)

    const accountCall = (db as never as { userAccount: { findUnique: { mock: { calls: unknown[][] } } } }).userAccount
      .findUnique.mock.calls[0][0] as { where: Record<string, unknown> }
    expect(accountCall.where).toEqual({ id_congregationId: { id: 42, congregationId: 7 } })

    const partsCall = (db as never as { programmeItems: { findMany: { mock: { calls: unknown[][] } } } }).programmeItems
      .findMany.mock.calls[0][0] as { where: Record<string, unknown> }
    // Personal calendar / ICS is publisher-facing — drafts must not appear
    // there. Only published schedules flow through.
    expect(partsCall.where).toMatchObject({
      rooms: { some: { OR: [{ assigneeId: 42 }, { assistantId: 42 }] } },
      schedule: { status: 'published' },
      event: { startDate: { gte: since } },
    })

    const rolesCall = (db as never as { dutyItems: { findMany: { mock: { calls: unknown[][] } } } }).dutyItems.findMany
      .mock.calls[0][0] as { where: Record<string, unknown> }
    expect(rolesCall.where).toMatchObject({
      OR: [{ assigneeId: 42 }, { assigneeGroup: { members: { some: { id: 42, leftAt: null } } } }],
      schedule: { status: 'published' },
      event: { startDate: { gte: since } },
    })

    // The person's absences: by their record (42 here), the account's when there is none.
    const absencesCall = (db as never as { absence: { findMany: { mock: { calls: unknown[][] } } } }).absence.findMany
      .mock.calls[0][0] as { where: Record<string, unknown> }
    expect(absencesCall.where).toMatchObject({ congregationId: 7, memberId: 42, startDate: { gte: since } })
  })

  it('marks days off as all-day events with end-date shifted by one day', async () => {
    const startDate = new Date('2026-04-10T00:00:00Z')
    const endDate = new Date('2026-04-12T00:00:00Z')
    const db = makeDb({
      daysOff: [
        { id: 5, startDate, endDate, createdAt: new Date('2026-04-01T00:00:00Z') },
        // Declared later.
        { id: 6, startDate, endDate, createdAt: new Date('2026-04-03T00:00:00Z') },
      ],
    })

    const items = await getPersonalAssignments(db, 42, 7, since)

    expect(items).toHaveLength(2)
    expect(items[0].kind).toBe('day-off')
    expect(items[0].allDay).toBe(true)
    expect(items[0].start).toEqual(startDate)
    expect(items[0].end.getUTCDate()).toBe(13)
    // Each absence by its own identifier.
    expect(items.map(item => item.uid)).toEqual(['absence-5', 'absence-6'])
    // Never edited: each one's last change is its declaration.
    expect(items.map(item => item.updatedAt)).toEqual([
      new Date('2026-04-01T00:00:00Z'),
      new Date('2026-04-03T00:00:00Z'),
    ])
  })

  it('distinguishes part assignee from assistant in UID and kind', async () => {
    const event = {
      name: 'Réunion',
      startDate: new Date('2026-04-10T18:00:00Z'),
      endDate: new Date('2026-04-10T20:00:00Z'),
    }
    const db = makeDb({
      parts: [
        {
          id: 10,
          assigneeId: 42,
          assistantId: 7,
          name: 'Trésors',
          section: 'Section 1',
          topic: '',
          note: '',
          updatedAt: new Date(),
          event,
        },
        {
          id: 11,
          assigneeId: 99,
          assistantId: 42,
          name: 'Lecture',
          section: 'Section 2',
          topic: '',
          note: '',
          updatedAt: new Date(),
          event,
        },
      ],
    })

    const items = await getPersonalAssignments(db, 42, 7, since)

    expect(items.find(i => i.uid === 'programme-part-assignee-10')?.kind).toBe('programme-part')
    expect(items.find(i => i.uid === 'programme-part-assistant-11')?.kind).toBe('programme-part-assistant')
  })

  // Whole days are whole days in the calendar too: their days in the congregation's zone, the end exclusive.
  it('gives a part and a duty on an event of whole days its days, all day', async () => {
    const event = {
      name: 'Nettoyage',
      allDay: true,
      startDate: new Date('2026-12-06T23:00:00Z'),
      endDate: new Date('2026-12-08T22:59:00Z'),
    }
    const row = { assistantId: null, section: '', topic: '', note: '', updatedAt: new Date(), event }
    const db = makeDb({
      parts: [{ ...row, id: 10, assigneeId: 42, name: 'Prière' }],
      serviceParts: [{ ...row, id: 20, assigneeId: 42, name: 'Sono' }],
    })

    const items = await getPersonalAssignments(db, 42, 7, since)

    for (const uid of ['programme-part-assignee-10', 'programme-service-role-20']) {
      expect(items.find(i => i.uid === uid)).toMatchObject({
        allDay: true,
        start: new Date('2026-12-07T00:00:00Z'),
        end: new Date('2026-12-09T00:00:00Z'),
      })
    }
  })

  // West of UTC, midnight is the day's morning in UTC: the days must stay the congregation's.
  it('gives whole days their days in a zone west of UTC too', async () => {
    const event = {
      name: 'Nettoyage',
      allDay: true,
      startDate: new Date('2026-12-07T05:00:00Z'),
      endDate: new Date('2026-12-09T04:59:00Z'),
    }
    const db = makeDb({
      timezone: 'America/New_York',
      parts: [
        {
          id: 10,
          assigneeId: 42,
          assistantId: null,
          name: 'Prière',
          section: '',
          topic: '',
          note: '',
          updatedAt: new Date(),
          event,
        },
      ],
    })

    const items = await getPersonalAssignments(db, 42, 7, since)

    expect(items.find(i => i.uid === 'programme-part-assignee-10')).toMatchObject({
      allDay: true,
      start: new Date('2026-12-07T00:00:00Z'),
      end: new Date('2026-12-09T00:00:00Z'),
    })
  })

  it('flattens all sources into one list', async () => {
    const event = {
      name: 'Réunion',
      startDate: new Date('2026-04-10T18:00:00Z'),
      endDate: new Date('2026-04-10T20:00:00Z'),
    }
    const db = makeDb({
      parts: [
        {
          id: 1,
          assigneeId: 42,
          assistantId: null,
          name: 'P',
          section: '',
          topic: '',
          note: '',
          updatedAt: new Date(),
          event,
        },
      ],
      serviceParts: [{ id: 2, assigneeId: 42, name: 'Sono', note: '', updatedAt: new Date(), event }],
      daysOff: [
        {
          id: 3,
          name: 'Absence',
          startDate: new Date('2026-04-12T00:00:00Z'),
          endDate: new Date('2026-04-12T00:00:00Z'),
          updatedAt: new Date(),
        },
      ],
    })

    const items = await getPersonalAssignments(db, 42, 7, since)
    expect(items).toHaveLength(3)
    expect(items.map(i => i.kind).sort()).toEqual(['day-off', 'programme-part', 'programme-service-role'])
  })

  // One rule for every kind of event, the most telling words first: a calendar on a phone cuts the title short.
  describe('titles', () => {
    const meeting = {
      name: 'Réunion de semaine',
      startDate: new Date('2026-04-10T17:30:00Z'),
      endDate: new Date('2026-04-10T19:15:00Z'),
    }
    const part = {
      assigneeId: 42,
      assistantId: null,
      section: '',
      topic: '',
      note: '',
      speakerLabel: null,
      readerLabel: null,
      preset: null,
      updatedAt: new Date(),
      event: meeting,
    }
    const kind = (key: PartPresetKey) => ({ key, speakerLabel: null, readerLabel: null })

    function itemsOf(rows: Parameters<typeof makeDb>[0]) {
      return getPersonalAssignments(makeDb(rows), 42, 7, since)
    }

    it('gives a part the slot the person holds, then its subject, the meeting and the section in the notes', async () => {
      const [item] = await itemsOf({
        parts: [
          {
            ...part,
            id: 1,
            name: '1re partie',
            section: 'Vie chrétienne',
            topic: 'Besoins de l’assemblée',
            preset: kind(PartPresetKey.MidweekTalk),
          },
        ],
      })
      expect(item.summary).toBe('Orateur · Besoins de l’assemblée')
      expect(item.description).toBe('Réunion de semaine — Vie chrétienne\n\nBonne préparation !')
    })

    it('names a student a student, so a school talk never reads as a public talk', async () => {
      const items = await itemsOf({
        parts: [
          {
            ...part,
            id: 1,
            name: '1re partie',
            topic: 'Commencer une conversation',
            preset: kind(PartPresetKey.SchoolDemonstration),
          },
          { ...part, id: 2, name: '3e partie', topic: 'Discours', preset: kind(PartPresetKey.SchoolTalk) },
          { ...part, id: 3, name: 'Discours public', topic: 'Un sujet', preset: kind(PartPresetKey.PublicTalk) },
        ],
      })
      expect(items.map(item => item.summary)).toEqual([
        'Élève · Commencer une conversation',
        'Élève · Discours',
        'Orateur · Un sujet',
      ])
    })

    it('gives a part without a subject its name after the slot, once when they are the same', async () => {
      const items = await itemsOf({
        parts: [
          { ...part, id: 1, name: 'Lecture de la Bible', preset: kind(PartPresetKey.BibleReading) },
          { ...part, id: 2, name: 'Président', preset: kind(PartPresetKey.Chairman) },
          { ...part, id: 3, name: 'Étude de La Tour de Garde', preset: kind(PartPresetKey.WatchtowerStudy) },
        ],
      })
      expect(items.map(item => item.summary)).toEqual([
        'Lecteur · Lecture de la Bible',
        'Président',
        'Conducteur · Étude de La Tour de Garde',
      ])
    })

    it('gives a prayer its name alone: its slot names no role', async () => {
      const [item] = await itemsOf({
        parts: [{ ...part, id: 1, name: 'Cantique et prière', preset: kind(PartPresetKey.Prayer) }],
      })
      expect(item.summary).toBe('Cantique et prière')
    })

    it('names the slot of a part without a kind by its own label, or the default', async () => {
      const items = await itemsOf({
        parts: [
          { ...part, id: 1, name: 'Annonces', speakerLabel: 'Ancien' },
          { ...part, id: 2, name: '2e partie' },
        ],
      })
      expect(items.map(item => item.summary)).toEqual(['Ancien · Annonces', 'Orateur · 2e partie'])
    })

    it('gives a helper the slot they hold as the part names it (its kind’s, its own, or the default), then the part', async () => {
      const helper = { ...part, assigneeId: 99, assistantId: 42 }
      const items = await itemsOf({
        parts: [
          { ...helper, id: 1, name: 'Étude de La Tour de Garde', preset: kind(PartPresetKey.WatchtowerStudy) },
          { ...helper, id: 2, name: '2e partie', topic: 'Commencer une conversation', readerLabel: 'Interlocuteur' },
          { ...helper, id: 3, name: 'Démonstration' },
        ],
      })
      expect(items.map(item => item.summary)).toEqual([
        'Lecteur · Étude de La Tour de Garde',
        'Interlocuteur · Commencer une conversation',
        'Lecteur · Démonstration',
      ])
    })

    it('gives a duty its name, then its event, and the event alone when the reader’s group holds it', async () => {
      const duty = { note: '', updatedAt: new Date() }
      const items = await itemsOf({
        serviceParts: [
          { ...duty, id: 1, assigneeId: 42, name: 'Sono (audio)', event: { ...meeting, name: 'Réunion du week-end' } },
          {
            ...duty,
            id: 2,
            assigneeId: 42,
            name: 'Conducteur',
            event: { ...meeting, name: 'Réunion pour la prédication' },
          },
          {
            ...duty,
            id: 3,
            assigneeId: null,
            assigneeGroup: { name: 'Nord' },
            name: 'Groupe chargé',
            event: { ...meeting, name: 'Semaine de nettoyage', allDay: true },
          },
        ],
      })
      expect(items.map(item => item.summary)).toEqual([
        'Sono (audio) · Réunion du week-end',
        'Conducteur · Réunion pour la prédication',
        'Semaine de nettoyage',
      ])
      // The group's duty: the event alone, the duty's name with the group in the notes.
      expect(items[2].description).toBe('Votre groupe (NORD) s’en charge : Groupe chargé.\n\nMerci à vous tous !')
    })

    it('gives an item without a name its event’s name', async () => {
      const items = await itemsOf({
        parts: [{ ...part, id: 1, name: '', preset: kind(PartPresetKey.Prayer) }],
        serviceParts: [{ id: 2, assigneeId: 42, name: '', note: '', updatedAt: new Date(), event: meeting }],
      })
      expect(items.map(item => item.summary)).toEqual(['Réunion de semaine', 'Réunion de semaine'])
    })
  })

  // The notes, written to the person: what they need first (who with, how long, where), a warm word, then the programme.
  describe('notes', () => {
    const meeting = {
      id: 300,
      templateId: null,
      name: 'Réunion de semaine',
      startDate: new Date('2026-04-10T17:30:00Z'),
      endDate: new Date('2026-04-10T19:15:00Z'),
    }
    const person = (firstname: string, lastname: string) => ({ firstname, lastname, anonymizedAt: null })
    const room = (key: string, name: string | null, order: number) => ({ name, key, order })
    const part = {
      id: 1,
      name: '1re partie',
      section: 'Applique-toi au ministère',
      topic: 'Commencer une conversation',
      note: '',
      durationMin: 3,
      speakerLabel: null,
      readerLabel: null,
      preset: { key: PartPresetKey.SchoolDemonstration, speakerLabel: null, readerLabel: null },
      assigneeId: 42,
      assistantId: 7,
      assignee: person('Julie', 'Martin'),
      assistant: person('Marie', 'Dupont'),
      externalSpeaker: null,
      updatedAt: new Date(),
      event: meeting,
    }
    const row = (over: object) => ({
      id: 1,
      roomId: 1,
      assigneeId: 42,
      assistantId: 7,
      externalSpeakerId: null,
      hasConflict: false,
      assignee: person('Julie', 'Martin'),
      assistant: person('Marie', 'Dupont'),
      externalSpeaker: null,
      room: room('main', null, 0),
      ...over,
    })

    function itemsOf(rows: Parameters<typeof makeDb>[0], baseUrl?: string) {
      return getPersonalAssignments(makeDb(rows), 42, 7, since, { baseUrl })
    }

    it('says who the person prepares the part with, how long it lasts and in which room, then links the programme', async () => {
      const [item] = await itemsOf(
        {
          parts: [
            {
              ...part,
              rooms: [
                row({
                  id: 1,
                  assigneeId: 50,
                  assistantId: 51,
                  assignee: person('A', 'A'),
                  assistant: person('B', 'B'),
                }),
                row({ id: 2, roomId: 2, room: room('b', 'Salle B', 1) }),
              ],
            },
          ],
        },
        'https://test.unitae.app',
      )
      expect(item.description).toBe(
        [
          'Réunion de semaine — Applique-toi au ministère',
          'Vous préparez cette partie avec Marie DUPONT (Interlocuteur). Elle dure 3 min. Rendez-vous en Salle B.',
          '',
          'Bonne préparation !',
          // No programme document lists an event without a type: the board's home.
          'Tout le programme : https://test.unitae.app/board',
        ].join('\n'),
      )
      expect(item.link).toBe('https://test.unitae.app/board')
    })

    it('names the other person by their slot, whichever side the person is on', async () => {
      const [item] = await itemsOf({
        parts: [
          {
            ...part,
            assigneeId: 99,
            assistantId: 42,
            assignee: person('Julie', 'Martin'),
            assistant: person('X', 'Y'),
          },
        ],
      })
      expect(item.description.split('\n')[1]).toBe(
        'Vous préparez cette partie avec Julie MARTIN (Élève). Elle dure 3 min.',
      )
    })

    it('says how long a part lasts without a partner, keeps the note, and leaves out what it does not know', async () => {
      const items = await itemsOf({
        parts: [
          { ...part, assistantId: null, assistant: null, note: 'Deux interviews' },
          { ...part, id: 2, assistantId: null, assistant: null, durationMin: null, section: '' },
        ],
      })
      expect(items.map(item => item.description)).toEqual([
        'Réunion de semaine — Applique-toi au ministère\nCette partie dure 3 min.\nÀ noter : Deux interviews\n\nBonne préparation !',
        'Réunion de semaine\n\nBonne préparation !',
      ])
    })

    it('never names an erased person', async () => {
      const [item] = await itemsOf({
        parts: [{ ...part, assistant: { firstname: '', lastname: '', anonymizedAt: new Date() } }],
      })
      expect(item.description).toContain('avec Utilisateur anonymisé (Interlocuteur)')
    })

    it('thanks the person for a duty, and the group for theirs', async () => {
      const duty = { note: '', updatedAt: new Date(), event: meeting }
      const items = await itemsOf({
        serviceParts: [
          { ...duty, id: 1, assigneeId: 42, name: 'Sono' },
          { ...duty, id: 2, assigneeId: null, assigneeGroup: { name: 'Nord' }, name: 'Gare' },
        ],
      })
      expect(items.map(item => item.description)).toEqual([
        'Merci pour votre aide !',
        'Votre groupe (NORD) s’en charge : Gare.\n\nMerci à vous tous !',
      ])
      // No base address: no link.
      expect(items.map(item => item.link)).toEqual([undefined, undefined])
    })
  })
})
