import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '~/database/generated/client'
import { getNextMeeting } from '~/features/dashboard/server/dashboard.server'
import { getUpcomingAssignments } from '~/features/dashboard/server/get-upcoming-assignments.server'
import { listBoardItems } from '~/features/display-board/server/board-reading.queries'
import {
  getContentVersion,
  getDynamicDocumentData,
  getDynamicPreview,
} from '~/features/display-board/server/dynamic-documents.server'
import { programmeScheduleChoices } from '~/features/display-board/server/programme-schedule-choices.queries'
import { listLastWeekAttendance, listServiceYearAttendance } from '~/features/events/server/attendance.queries'
import { listCongregationAbsences } from '~/features/events/server/days-off.queries'
import { type EventViewer, eventViewer, NO_ACCOUNT, seesEvent } from '~/features/events/server/event-visibility.server'
import {
  getSpeakerVisits,
  listExternalSpeakerOptions,
  listRecentSpeakerParts,
  listSpeakerDirectory,
} from '~/features/events/server/external-speakers.queries'
import { listExternalSpeakerCadence } from '~/features/events/server/list-external-speaker-cadence.server'
import { listUserCadence } from '~/features/events/server/list-user-cadence.server'
import { listUserServiceCadence } from '~/features/events/server/list-user-service-cadence.server'
import {
  findLastAssignmentsForMembers,
  findUpcomingAssignmentsForMember,
} from '~/features/events/server/member-engagement.queries'
import { getPersonalAssignments } from '~/features/events/server/personal-assignments.server'
import { congregationHasProgrammes, listProgrammes } from '~/features/events/server/programme-list.queries'
import { listSlotCandidateFacts } from '~/features/events/server/slot-candidate-facts.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import type { CongregationId, MemberId } from '~/shared/types/branded'

// Every reader of events, asked as someone an event is not for, as one of its group, and as whoever prepares the
// programmes (spec §9, D35): the first learns nothing of it, the others do. One past and one to come, published, and one
// to come in draft: a filter that replaced « has a published schedule » would show a member the draft. The attendance
// page hides nothing (D80). Built and rolled back. A file reading events without the rule fails event-readers.test.ts.

const testDb = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: process.env.DB_RUNTIME_URL ?? process.env.DB_URL,
    max: 3,
    connectionTimeoutMillis: 5000,
  }),
})

class Rollback extends Error {}

afterAll(async () => {
  await testDb.$disconnect()
})

const DAY = 24 * 60 * 60 * 1000
const TIME_ZONE = 'Europe/Paris'
const NOW = new Date()
const at = (days: number) => new Date(NOW.getTime() + days * DAY)

interface Asked {
  congregationId: number
  kindId: number
  /** The events by their place: what a reader may learn of. */
  past: { id: number; startDate: Date }
  coming: { id: number; startDate: Date }
  draft: { id: number; startDate: Date }
  holderId: MemberId
  speakerId: number
  /** An event for everyone of the same kind, far ahead: where the pickers are opened. */
  open: { id: number; templateId: number; startDate: Date; endDate: Date }
}

type Reader = (db: TransactionClient, asked: Asked, viewer: EventViewer) => Promise<boolean>

const same = (date: Date | string, event: { startDate: Date }) => new Date(date).getTime() === event.startDate.getTime()

const document = (asked: Asked) => ({
  kinds: [asked.kindId],
  horizon: 'all',
  showHours: true,
  text: '',
})
const programme = (asked: Asked) => ({
  templates: [{ templateId: asked.kindId, parts: true, services: true }],
  groupBy: 'date',
})

// What each says of a published event of the group's.
const READERS: [string, Reader][] = [
  [
    'the programmes list',
    async (db, asked, viewer) => {
      const listed = await listProgrammes(db, {
        congregationId: asked.congregationId,
        from: at(-60),
        to: at(20),
        viewer,
      })
      return listed.some(event => event.id === asked.coming.id)
    },
  ],
  [
    'whether the congregation has a programme',
    (db, asked, viewer) =>
      db.event
        .deleteMany({ where: { id: asked.open.id, congregationId: asked.congregationId } })
        .then(() => congregationHasProgrammes(db, asked.congregationId, { viewer })),
  ],
  [
    'the next meeting on the home page',
    // The draft a day before the coming meeting is the next one for a group member (D64): either shows as theirs.
    async (db, asked, viewer) => {
      const next = (await getNextMeeting(db, 0, asked.congregationId, viewer))?.id
      return next === asked.coming.id || next === asked.draft.id
    },
  ],
  [
    'the board’s programme document',
    async (db, asked, viewer) => {
      const data = await getDynamicDocumentData(db, 'programme', null, asked.congregationId, viewer, {
        dynamicConfig: programme(asked),
      })
      return data?.type === 'programme' && data.events.some(event => event.id === asked.coming.id)
    },
  ],
  [
    'a programme document from before its settings',
    async (db, asked, viewer) => {
      const data = await getDynamicDocumentData(db, 'programme', 'reader-kind', asked.congregationId, viewer)
      return data?.type === 'programme' && data.events.some(event => event.id === asked.coming.id)
    },
  ],
  [
    'the board’s events list',
    async (db, asked, viewer) => {
      const data = await getDynamicDocumentData(db, 'events-list', null, asked.congregationId, viewer, {
        dynamicConfig: document(asked),
      })
      return (
        data?.type === 'events-list' &&
        data.plan.groups.flatMap(group => group.entries).some(entry => entry.id === asked.coming.id)
      )
    },
  ],
  [
    'the programme document’s card',
    async (db, asked, viewer) => {
      const card = await getDynamicPreview(db, 'programme', null, asked.congregationId, viewer, programme(asked))
      const day = asked.coming.startDate.toLocaleDateString('fr', { day: 'numeric', month: 'short' })
      return card?.includes(day) === true
    },
  ],
  [
    'the events list’s card',
    async (db, asked, viewer) => {
      // The card counts the events the reader sees, drafts included (D64): it is there, and the list it counts holds the
      // coming meeting for this reader, which a congregation's other events never make true for an outsider.
      const card = await getDynamicPreview(db, 'events-list', null, asked.congregationId, viewer, document(asked))
      const data = await getDynamicDocumentData(db, 'events-list', null, asked.congregationId, viewer, {
        dynamicConfig: document(asked),
      })
      return (
        card != null &&
        data?.type === 'events-list' &&
        data.plan.groups.flatMap(group => group.entries).some(entry => entry.id === asked.coming.id)
      )
    },
  ],
  ...(
    [
      ['the programme document', 'programme', null, programme],
      ['a programme document from before its settings', 'programme', 'reader-kind', () => undefined],
      ['the events list', 'events-list', null, document],
    ] as const
  ).map(([label, type, ref, config]): [string, Reader] => [
    `when ${label} changed`,
    async (db, asked, viewer) => {
      const version = () => getContentVersion(db, type, ref, asked.congregationId, viewer, config(asked))
      const before = await version()
      const touched = new Date(Date.now() + DAY)
      const where = { eventId: asked.coming.id, congregationId: asked.congregationId }
      await db.event.update({
        where: { id_congregationId: { id: asked.coming.id, congregationId: asked.congregationId } },
        data: { updatedAt: touched },
      })
      await db.schedule.updateMany({ where, data: { updatedAt: touched } })
      await db.item.updateMany({ where, data: { updatedAt: touched } })
      return before?.getTime() !== (await version())?.getTime()
    },
  ]),
  [
    'whether a document is unread',
    async (db, asked, viewer) => {
      const { congregationId } = asked
      const account = await db.userAccount.create({
        data: { email: `reader-${asked.coming.id}@test.com`, password: 'x', congregationId },
      })
      const section = await db.boardSection.create({ data: { name: 'Réunions', order: 1, congregationId } })
      const settings = await db.boardDynamicDocumentSettings.create({
        data: {
          title: 'Programme',
          dynamicType: 'programme',
          dynamicConfig: programme(asked),
          sectionId: section.id,
          visibleFrom: at(-90),
          createdAt: at(-90),
          congregationId,
        } as never,
      })
      const read = new Date(Date.now() + DAY / 2)
      await db.boardDynamicDocumentView.create({
        data: { settingsId: settings.id, userId: account.id, viewedAt: read } as never,
      })
      await db.event.updateMany({
        where: { id: asked.coming.id, congregationId },
        data: { updatedAt: new Date(Date.now() + DAY) },
      })
      const { items } = await listBoardItems(db, { userId: account.id, congregationId, now: new Date(), viewer })
      const changed = items.find(item => item.id === settings.id)
      return changed?.kind === 'dynamic' && changed.changedAt != null && changed.changedAt > read
    },
  ],
  [
    'the schedules a programme document may choose',
    async (db, asked, viewer) => {
      const kinds = await programmeScheduleChoices(db, asked.congregationId, viewer, {}, NOW)
      const choices = kinds.find(kind => kind.id === asked.kindId)?.schedules ?? []
      return choices.some(choice => choice.title === 'Équipe du Nord')
    },
  ],
  [
    'an absence’s conflicts',
    async (db, asked, viewer) => {
      const absences = await listCongregationAbsences(db, {
        congregationId: asked.congregationId,
        from: at(-1),
        to: at(20),
        viewer,
      })
      return absences.flatMap(absence => absence.conflicts).some(conflict => conflict.eventId === asked.coming.id)
    },
  ],
  [
    'a record’s assignments to come',
    async (db, asked, viewer) =>
      (
        await findUpcomingAssignmentsForMember(db, asked.holderId, asked.congregationId as CongregationId, viewer, NOW)
      ).some(assignment => assignment.eventId === asked.coming.id),
  ],
  [
    'the publishers list’s last assignment',
    async (db, asked, viewer) =>
      (
        await findLastAssignmentsForMembers(db, [asked.holderId], asked.congregationId as CongregationId, viewer, NOW)
      ).has(asked.holderId),
  ],
  [
    'a speaker’s visits',
    async (db, asked, viewer) => {
      const visits = await getSpeakerVisits(db, asked.congregationId, asked.speakerId, viewer, NOW)
      return [...visits.upcoming, ...visits.past].some(visit =>
        [asked.coming.id, asked.past.id].includes(visit.eventId),
      )
    },
  ],
  [
    'a speaker’s recent visits',
    async (db, asked, viewer) =>
      (await listRecentSpeakerParts(db, asked.congregationId, asked.speakerId, viewer, NOW)).length > 0,
  ],
  [
    'the speakers’ directory',
    async (db, asked, viewer) => {
      const directory = await listSpeakerDirectory(db, asked.congregationId, viewer, NOW)
      const speaker = directory.speakers.find(each => each.id === asked.speakerId)
      return (speaker?.visitCount ?? 0) > 0 || speaker?.lastVisit != null || speaker?.nextVisit != null
    },
  ],
  [
    'the order the speakers are offered in',
    async (db, asked, viewer) => {
      // Never came, and after them alphabetically: first unless the other's visit counts.
      const other = await db.externalSpeaker.create({
        data: { name: 'ZZ jamais venu', congregationId: asked.congregationId },
      })
      const options = await listExternalSpeakerOptions(db, asked.congregationId, viewer, NOW)
      return options.findIndex(each => each.id === other.id) < options.findIndex(each => each.id === asked.speakerId)
    },
  ],
  [
    'who last held a part',
    async (db, asked, viewer) => {
      const facts = await listSlotCandidateFacts(db, {
        event: asked.open,
        congregationId: asked.congregationId,
        target: {
          kind: 'part',
          assignmentId: 0,
          partName: 'Conduite',
          partSection: '',
          slot: 'assignee',
          roomId: null,
        },
        viewer,
      })
      return facts.lastAssignedAt[asked.holderId] != null
    },
  ],
  [
    'which speaker last gave a part',
    async (db, asked, viewer) => {
      const facts = await listSlotCandidateFacts(db, {
        event: asked.open,
        congregationId: asked.congregationId,
        target: {
          kind: 'part',
          assignmentId: 0,
          partName: 'Discours',
          partSection: '',
          slot: 'assignee',
          roomId: null,
        },
        viewer,
      })
      return facts.speakers.lastAssignedAt[asked.speakerId] != null
    },
  ],
  [
    'who last held a service',
    async (db, asked, viewer) => {
      const facts = await listSlotCandidateFacts(db, {
        event: asked.open,
        congregationId: asked.congregationId,
        target: { kind: 'service', assignmentId: 0, serviceName: 'Cartes' },
        viewer,
      })
      return facts.lastAssignedAt[asked.holderId] != null
    },
  ],
  [
    'a person’s rotation on a part',
    async (db, asked, viewer) => {
      const cadence = await listUserCadence(db, {
        userId: asked.holderId,
        event: asked.open,
        congregationId: asked.congregationId,
        viewer,
        partName: 'Conduite',
        partSection: '',
        slot: 'assignee',
        room: null,
        pastCount: 6,
        futureCount: 6,
      })
      return cadence.hasHistory || [...cadence.past, ...cadence.future].some(entry => same(entry.date, asked.past))
    },
  ],
  [
    'a person’s rotation on a service',
    async (db, asked, viewer) => {
      const cadence = await listUserServiceCadence(db, {
        userId: asked.holderId,
        event: asked.open,
        congregationId: asked.congregationId,
        viewer,
        servicePartName: 'Cartes',
        pastCount: 6,
        futureCount: 6,
      })
      return cadence.hasHistory || [...cadence.past, ...cadence.future].some(entry => same(entry.date, asked.past))
    },
  ],
  [
    'a speaker’s rotation on a part',
    async (db, asked, viewer) => {
      const cadence = await listExternalSpeakerCadence(db, {
        externalSpeakerId: asked.speakerId,
        event: asked.open,
        congregationId: asked.congregationId,
        viewer,
        partName: 'Discours',
        partSection: '',
        pastCount: 6,
        futureCount: 6,
      })
      return cadence.hasHistory || [...cadence.past, ...cadence.future].some(entry => same(entry.date, asked.past))
    },
  ],
]

/** What a reader shows each viewer, each on a congregation of its own. */
async function shown(reader: Reader) {
  const answers: boolean[] = []
  for (const who of ['outside', 'nobody', 'group', 'prepares'] as const) answers.push(await ask(reader, who))
  const [outside, nobody, group, prepares] = answers
  return { outside, nobody, group, prepares }
}

async function ask(reader: Reader, who: 'outside' | 'nobody' | 'group' | 'prepares'): Promise<boolean> {
  let answer: boolean | undefined
  try {
    await testDb.$transaction(
      async tx => {
        const db = tx as unknown as TransactionClient
        const stamp = `audience-readers-${process.pid}-${globalThis.performance.now().toString().replace('.', '')}`
        const congregationId = (
          await tx.congregation.create({ data: { name: stamp, slug: stamp, active: true, timezone: TIME_ZONE } })
        ).id
        await tx.$executeRawUnsafe(`SET LOCAL app.congregation_id = '${String(congregationId)}'`)
        const kind = await tx.eventTemplate.create({
          // Counted apart: the one kind with counts an audience may hold (D80), so « Prochaine réunion » reads it.
          data: { name: 'Prédication', key: 'reader-kind', attendanceKind: 'separate', congregationId },
        })
        const person = (lastname: string) => tx.member.create({ data: { firstname: 'P', lastname, congregationId } })
        const [holder, reads, outside] = [await person('Tient'), await person('Lit'), await person('Dehors')]
        const group = await tx.publisherGroup.create({
          data: { name: 'Nord', adress: '', responsibleId: reads.id, congregationId },
        })
        const speaker = await tx.externalSpeaker.create({ data: { name: 'AA orateur', congregationId } })
        const event = async (days: number, { draft = false, restricted = true } = {}) => {
          const created = await tx.event.create({
            data: {
              name: 'Prédication',
              startDate: at(days),
              endDate: new Date(at(days).getTime() + 60 * 60 * 1000),
              templateId: kind.id,
              status: draft ? 'draft' : 'released',
              restricted,
              congregationId,
            },
          })
          if (!restricted) return created
          await tx.eventAudience.create({ data: { eventId: created.id, groupId: group.id, congregationId } })
          const status = draft ? 'draft' : 'published'
          const parts = await tx.schedule.create({
            data: { eventId: created.id, kind: 'programme', key: 'programme', status, congregationId },
          })
          const duties = await tx.schedule.create({
            data: { eventId: created.id, kind: 'duty', name: 'Équipe du Nord', status, congregationId },
          })
          const item = (scheduleId: number, data: Record<string, unknown>) =>
            tx.item.create({ data: { eventId: created.id, scheduleId, congregationId, ...data } as never })
          const conduct = await item(parts.id, { name: 'Conduite', assigneeId: holder.id, hasConflict: true })
          const talk = await item(parts.id, { name: 'Discours', externalSpeakerId: speaker.id })
          await item(duties.id, { name: 'Cartes', assigneeId: holder.id, hasConflict: true })
          // A part's people are on its room's row (parallel rooms).
          await tx.itemRoom.updateMany({
            where: { itemId: conduct.id, congregationId },
            data: { assigneeId: holder.id, hasConflict: true },
          })
          await tx.itemRoom.updateMany({
            where: { itemId: talk.id, congregationId },
            data: { externalSpeakerId: speaker.id },
          })
          return created
        }
        const past = await event(-30)
        const coming = await event(2)
        const draft = await event(1, { draft: true })
        const open = await event(60, { restricted: false })
        await tx.absence.create({
          data: { startDate: at(1), endDate: at(3), memberId: holder.id, congregationId } as never,
        })

        const viewers: Record<typeof who, EventViewer> = {
          outside: { prepares: false, memberId: outside.id, groupIds: [], roleIds: [] },
          nobody: NO_ACCOUNT,
          group: { prepares: false, memberId: reads.id, groupIds: [group.id], roleIds: [] },
          prepares: { prepares: true },
        }
        answer = await reader(
          db,
          {
            congregationId,
            kindId: kind.id,
            past,
            coming,
            draft,
            holderId: holder.id as MemberId,
            speakerId: speaker.id,
            open: { id: open.id, templateId: kind.id, startDate: open.startDate, endDate: open.endDate },
          },
          viewers[who],
        )
        throw new Rollback()
      },
      { timeout: 30_000 },
    )
  } catch (caught) {
    if (!(caught instanceof Rollback)) throw caught
  }
  if (answer == null) throw new Error('nothing answered')
  return answer
}

describe('an event for a group', () => {
  it.each(READERS)('shows in %s to its group and to who prepares it, never to anybody else', async (_label, reader) => {
    expect(await shown(reader)).toEqual({ outside: false, nobody: false, group: true, prepares: true })
  })

  // The members' surfaces keep « has a published schedule » beside the audience (D46).
  const MEMBERS: [string, Reader][] = [
    [
      'the board’s programme document',
      async (db, asked, viewer) => {
        const data = await getDynamicDocumentData(db, 'programme', null, asked.congregationId, viewer, {
          dynamicConfig: programme(asked),
        })
        return data?.type === 'programme' && data.events.some(event => event.id === asked.draft.id)
      },
    ],
    [
      'a record’s assignments to come',
      async (db, asked, viewer) =>
        (
          await findUpcomingAssignmentsForMember(
            db,
            asked.holderId,
            asked.congregationId as CongregationId,
            viewer,
            NOW,
          )
        ).some(assignment => assignment.eventId === asked.draft.id),
    ],
  ]
  it.each(MEMBERS)('stays out of %s while a draft, for whoever reads', async (_label, reader) => {
    expect(await shown(reader)).toEqual({ outside: false, nobody: false, group: false, prepares: false })
  })

  // An event has no status (D64): the event surfaces list it to its group while it is a draft, a schedule surface
  // (the board's programme document, above) still does not.
  const EVENT_SURFACES: [string, Reader][] = [
    [
      'the next meeting',
      async (db, asked, viewer) => (await getNextMeeting(db, 0, asked.congregationId, viewer))?.id === asked.draft.id,
    ],
    [
      'the board’s events list',
      async (db, asked, viewer) => {
        const data = await getDynamicDocumentData(db, 'events-list', null, asked.congregationId, viewer, {
          dynamicConfig: document(asked),
        })
        return (
          data?.type === 'events-list' &&
          data.plan.groups.flatMap(group => group.entries).some(entry => entry.id === asked.draft.id)
        )
      },
    ],
  ]
  it.each(EVENT_SURFACES)('shows %s to its group while a draft (D64)', async (_label, reader) => {
    expect(await shown(reader)).toEqual({ outside: false, nobody: false, group: true, prepares: true })
  })
})

// User, 2026-12-03: « Mes prochaines attributions » shows what one holds on a private event, as on any other, and so does
// the calendar feed: whoever holds it sees the event.
describe('what one holds on an event for a group one is not in', () => {
  it('shows on the home page, in the calendar feed, and opens the event', async () => {
    const holds: Reader = async (db, asked) => {
      const { congregationId, holderId } = asked
      const account = await db.userAccount.create({
        data: { email: `holder-${asked.coming.id}@test.com`, password: 'x', memberId: holderId, congregationId },
      })
      const viewer = await eventViewer(db, {
        can: () => false,
        account: { id: account.id, memberId: holderId, congregationId },
      })
      const upcoming = await getUpcomingAssignments(db, holderId, congregationId, NOW)
      const feed = await getPersonalAssignments(db, account.id, congregationId, NOW)
      const opens = await seesEvent(db, viewer, asked.coming.id, congregationId)
      const shows = (event: { startDate: Date }) => upcoming.some(each => same(each.eventStartDate, event))
      return shows(asked.coming) && !shows(asked.draft) && feed.some(item => same(item.start, asked.coming)) && opens
    }
    expect(await ask(holds, 'outside')).toBe(true)
  })
})

// User, 2026-12-03: nothing is hidden on the attendance page.
describe('attendance', () => {
  const counted = async (db: TransactionClient, asked: Asked) => {
    const events = await listServiceYearAttendance(db, {
      congregationId: asked.congregationId,
      serviceYear: serviceYearOf(asked.past.startDate),
      timeZone: TIME_ZONE,
    } as never)
    return events.some(event => event.eventId === asked.past.id)
  }
  it('lists every counted event, whoever it is for', async () => {
    expect(await ask(counted, 'nobody')).toBe(true)
  })

  it('says nothing of it in the programme’s line, which everyone reads and which prints', async () => {
    const line: Reader = async (db, asked) => {
      const monday = new Date(asked.past.startDate.getTime() + 7 * DAY)
      const week = await listLastWeekAttendance(db, {
        congregationId: asked.congregationId,
        timeZone: TIME_ZONE,
        now: monday,
      })
      return week.length > 0
    }
    expect(await ask(line, 'nobody')).toBe(false)
  })
})

function serviceYearOf(date: Date): number {
  return date.getMonth() >= 8 ? date.getFullYear() : date.getFullYear() - 1
}
