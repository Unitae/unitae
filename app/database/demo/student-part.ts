import { PartPresetKey } from '../../features/events/model/part-preset.type'
import { roomBeingAssigned } from '../../features/events/model/part-rooms'
import { ScheduleKind, ScheduleStatus } from '../../features/events/model/schedule.type'
import type { TransactionClient } from '../../shared/infra/db.server'
import { pickStudentPart } from './demo-publisher'

/**
 * The demo's publisher holds no role, and in the demo the sisters who do have no coming part: she takes the student's
 * place in a demonstration of the next three weeks given to a sister, so her home page lists an assignment (written on the
 * part's room row, where the app reads it). Nothing
 * when she already has one then, or when every demonstration falls in one of her absences.
 */
export async function giveStudentPart(prisma: TransactionClient, congregationId: number, memberId: number, now: Date) {
  // The home page lists the next four weeks of released programmes; a copy lives a day at most once seeded.
  const soon = new Date(now.getTime() + 21 * 24 * 60 * 60 * 1000)
  const coming = {
    event: { startDate: { gte: now, lte: soon } },
    schedule: { kind: ScheduleKind.Programme, status: ScheduleStatus.Published },
  }
  const already = await prisma.item.count({
    where: { congregationId, ...coming, OR: [{ assigneeId: memberId }, { assistantId: memberId }] },
  })
  if (already > 0) return
  // One query at a time: the transaction client runs one query at a time.
  const parts = await prisma.item.findMany({
    where: {
      congregationId,
      ...coming,
      preset: { key: PartPresetKey.SchoolDemonstration },
      assignee: { isMale: false },
      assistantId: { not: memberId },
    },
    select: { id: true, event: { select: { startDate: true } }, schedule: { select: { status: true } } },
  })
  const absences = await prisma.absence.findMany({
    where: { congregationId, memberId },
    select: { startDate: true, endDate: true },
  })
  const id = pickStudentPart(
    parts.map(part => ({
      id: part.id,
      startDate: part.event.startDate,
      published: part.schedule?.status === 'published',
    })),
    absences,
  )
  if (id == null) return
  // The item takes the person, then the room row of the room being assigned holds it.
  const item = await prisma.item.update({
    where: { id },
    data: { assigneeId: memberId, updatedAt: now },
    select: { id: true, rooms: { select: { id: true, roomId: true, room: { select: { key: true } } } } },
  })
  const row = roomBeingAssigned(item.rooms)
  if (row == null) return
  await prisma.itemRoom.update({ where: { id: row.id }, data: { assigneeId: memberId } })
  await prisma.item.update({ where: { id: item.id }, data: { updatedAt: now } })
}
