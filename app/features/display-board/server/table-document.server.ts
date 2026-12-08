import type { Prisma } from '~/database/generated/client'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import {
  planTable,
  type TableConfig,
  type TableEvent,
  type TableHolder,
  tableWindow,
} from '~/features/display-board/model/table-sheet'
import { scheduleHoldersOf } from '~/features/display-board/server/table-holders.queries'
import { type EventViewer, seenBy } from '~/features/events/index.server'
import * as m from '~/i18n/paraglide/messages'
import type { TransactionClient } from '~/shared/infra/db.server'
import { startOfDay } from '~/shared/utils/calendar-day'

// The « Tableau de rotation » data: the events of one type over the chosen months, from the first of the current
// month, with the tasks of their one published schedule (a draft is never shown). Each task's holder is read on the
// item; the choice answers the type shows give each row its markers. Text answers never print on a row: the document's
// own text block is the one place for instructions.

async function timezoneOf(db: TransactionClient, congregationId: number): Promise<string> {
  const { timezone } = await db.congregation.findFirstOrThrow({
    where: { id: congregationId },
    select: { timezone: true },
  })
  return timezone
}

/** The events the table lists: its type, its schedule published, in the window, visible to this reader. */
function tableWhere(
  config: TableConfig,
  congregationId: number,
  now: Date,
  timeZone: string,
  viewer: EventViewer,
): Prisma.EventWhereInput {
  const { start, end } = tableWindow(now, timeZone, config.months)
  return {
    congregationId,
    templateId: config.kindId,
    // An event under way on the Monday counts: its row is the current week's.
    endDate: { gte: startOfDay(start, timeZone) },
    startDate: { lt: startOfDay(end, timeZone) },
    schedules: { some: { status: 'published', scheduleTemplateId: config.scheduleTemplateId } },
    ...seenBy(viewer),
  }
}

/** Who holds a duty, as the reader's own marks it: the reader's member, or one of the reader's groups. */
function holderOf(
  item: {
    assigneeId: number | null
    assignee: { firstname: string | null; lastname: string | null; anonymizedAt: Date | null; id: number } | null
    assigneeGroupId: number | null
    assigneeGroup: { id: number; name: string } | null
    assigneeText: string | null
  },
  reader: { memberId: number | null; groupIds: readonly number[] },
): TableHolder | null {
  if (item.assignee != null) {
    const { id, firstname, lastname, anonymizedAt } = item.assignee
    return { kind: 'person', person: { firstname, lastname, anonymizedAt }, memberId: id }
  }
  if (item.assigneeGroup != null) {
    return {
      kind: 'group',
      id: item.assigneeGroup.id,
      name: item.assigneeGroup.name,
      mine: reader.groupIds.includes(item.assigneeGroup.id),
    }
  }
  return item.assigneeText == null ? null : { kind: 'text', text: item.assigneeText }
}

/** The document as the board and its PDF show it, as of `now`, in the congregation's zone. */
export async function tableDocument(
  db: TransactionClient,
  congregationId: number,
  config: TableConfig,
  now: Date,
  locale: string,
  viewer: EventViewer,
) {
  const timeZone = await timezoneOf(db, congregationId)
  const reader = viewer.prepares ? { memberId: null, groupIds: [] } : viewer
  const rows = await db.event.findMany({
    where: tableWhere(config, congregationId, now, timeZone, viewer),
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      startDate: true,
      endDate: true,
      restricted: true,
      schedules: {
        where: { status: 'published', scheduleTemplateId: config.scheduleTemplateId },
        select: {
          items: {
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            select: {
              name: true,
              order: true,
              assigneeId: true,
              assigneeText: true,
              assigneeGroupId: true,
              assignee: { select: { id: true, firstname: true, lastname: true, anonymizedAt: true } },
              assigneeGroup: { select: { id: true, name: true } },
            },
          },
        },
      },
      fieldValues: {
        where: { field: { showOnDocuments: true, eventKindId: config.kindId, type: 'choice' } },
        select: { value: true, field: { select: { id: true, order: true } } },
      },
    },
  })

  const events: TableEvent[] = rows.map(row => {
    const answers = [...row.fieldValues].sort((a, b) => a.field.order - b.field.order || a.field.id - b.field.id)
    return {
      id: row.id,
      startDate: row.startDate,
      endDate: row.endDate,
      restricted: row.restricted,
      markers: answers.filter(answer => answer.value.trim() !== '').map(answer => answer.value.trim()),
      duties: row.schedules.flatMap(schedule =>
        schedule.items.map(item => ({
          order: item.order,
          name: item.name,
          holder: holderOf(item, reader),
        })),
      ),
    }
  })

  const holders = await scheduleHoldersOf(db, congregationId, config.scheduleTemplateId)
  return {
    type: DynamicType.Table,
    plan: planTable(events, config, { timeZone, locale, now, holders }),
  } as const
}

/** When the table last changed, for « À jour » and the notices to its readers. */
export async function tableVersion(
  db: TransactionClient,
  congregationId: number,
  config: TableConfig,
  now: Date,
  viewer: EventViewer,
): Promise<Date | null> {
  const where = tableWhere(config, congregationId, now, await timezoneOf(db, congregationId), viewer)
  const [event, schedule, assignment, answer] = await Promise.all([
    db.event.findFirst({ where, orderBy: { updatedAt: 'desc' }, select: { updatedAt: true } }),
    // The cells: a duty handed to another group or person changes the table without touching its event.
    db.item.findFirst({
      where: {
        congregationId,
        schedule: { status: 'published', scheduleTemplateId: config.scheduleTemplateId },
        event: where,
      },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    }),
    db.schedule.findFirst({
      where: { congregationId, event: where, scheduleTemplateId: config.scheduleTemplateId },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    }),
    db.eventFieldValue.findFirst({
      where: {
        congregationId,
        field: { showOnDocuments: true, eventKindId: config.kindId, type: 'choice' },
        event: where,
      },
      orderBy: { updatedAt: 'desc' },
      select: { updatedAt: true },
    }),
  ])
  const dates = [event?.updatedAt, schedule?.updatedAt, assignment?.updatedAt, answer?.updatedAt].filter(
    (d): d is Date => d instanceof Date,
  )
  if (dates.length === 0) return null
  return dates.reduce((latest, date) => (date.getTime() > latest.getTime() ? date : latest))
}

/** The card's line on the board: how many weeks the table lists, or nothing when it lists none. */
export async function tablePreview(
  db: TransactionClient,
  congregationId: number,
  config: TableConfig,
  now: Date,
  viewer: EventViewer,
): Promise<string | null> {
  const count = await db.event.count({
    where: tableWhere(config, congregationId, now, await timezoneOf(db, congregationId), viewer),
  })
  return count > 0 ? m.board_table_preview({ count }) : null
}
