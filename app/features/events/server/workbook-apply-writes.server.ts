import { getPartAssignmentAllowedRoleIds } from '~/features/events/server/allowed-roles.server'
import { addPartAssignment, deletePartAssignment } from '~/features/events/server/event-parts.server'
import type { AssignmentDiff } from '~/features/events/server/notify-assignment.server'
import { buildAssignmentContext, dispatchAssignmentDiffs } from '~/features/events/server/notify-assignment.server'
import { cancelPendingAssignmentNotices } from '~/features/events/server/pending-notices.server'
import type { PresetRow, ProgrammeItem } from '~/features/events/server/workbook-programme.queries'
import type { TransactionClient } from '~/shared/infra/db.server'

// The writes of an applied workbook proposal on one programme's items. Each one tells the people it takes a part from
// (dispatchAssignmentDiffs: only on a published schedule, before the item goes), and on a draft cancels the notices
// still waiting for the items it touches, as the part writers do. An added part is named from the proposal, its title
// goes in its topic, and it is created at its anchor's order, then placed by applyOrder.

/** What the writes act on: the programme, the schedule's publication and who is acting. */
export interface ApplyContext {
  db: TransactionClient
  congregationId: number
  actorId: number
  event: { id: number; name: string; startDate: Date; templateId: number | null }
  published: boolean
  locale: string
  timezone: string
}

/** Who holds a part, as a removal: its speaker (assignee) and reader (assistant), main room and each room, once each. */
export function heldMembers(item: ProgrammeItem): AssignmentDiff[] {
  const diffs: AssignmentDiff[] = []
  const seen = new Set<string>()
  const hold = (memberId: number | null, role: AssignmentDiff['role']) => {
    if (memberId == null || seen.has(`${memberId}:${role}`)) return
    seen.add(`${memberId}:${role}`)
    diffs.push({ role, previousMemberId: memberId, newMemberId: null })
  }
  hold(item.assigneeId, 'speaker')
  hold(item.assistantId, 'reader')
  for (const row of item.rooms) {
    hold(row.assigneeId, 'speaker')
    hold(row.assistantId, 'reader')
  }
  return diffs
}

/** Tells the people a part takes from that they no longer hold it (a published schedule only; the dispatch decides). */
async function tellHolders(ctx: ApplyContext, item: ProgrammeItem): Promise<void> {
  const diffs = heldMembers(item)
  if (diffs.length === 0) return
  await dispatchAssignmentDiffs(
    ctx.db,
    buildAssignmentContext({
      event: ctx.event,
      assignmentName: item.name,
      entityType: 'Item',
      entityId: item.id,
      congregationId: ctx.congregationId,
      actorId: ctx.actorId,
      locale: ctx.locale,
      timezone: ctx.timezone,
    }),
    diffs,
  )
}

async function cancelOnDraft(ctx: ApplyContext, itemIds: number[]): Promise<void> {
  if (!ctx.published) await cancelPendingAssignmentNotices(ctx.db, ctx.congregationId, itemIds)
}

/**
 * Marks the programme as filled from the workbook: the programmes list stops offering the workbook link for it.
 * Written on every applied proposal, even one with no change, so a programme that already matched is marked too.
 */
export async function markWorkbookFilled(db: TransactionClient, congregationId: number, scheduleId: number) {
  await db.schedule.update({
    where: { id_congregationId: { id: scheduleId, congregationId } },
    data: { workbookFilledAt: new Date() },
  })
}

/** Sets a part's topic and length, never its name. */
export async function fillItem(
  db: TransactionClient,
  congregationId: number,
  itemId: number,
  topic: string,
  durationMin: number,
): Promise<void> {
  await db.item.update({ where: { id_congregationId: { id: itemId, congregationId } }, data: { topic, durationMin } })
}

/**
 * Gives a part a type: its capability (labels, external speaker) as the type says, the type's id. With `clearPeople`,
 * whoever it held is taken off it, and told; without, the people it holds stay (a part untyped until now).
 */
export async function retypeItem(
  ctx: ApplyContext,
  item: ProgrammeItem,
  preset: PresetRow,
  options: { clearPeople: boolean },
): Promise<void> {
  const { db, congregationId } = ctx
  if (options.clearPeople) await tellHolders(ctx, item)
  await cancelOnDraft(ctx, [item.id])
  const where = { id_congregationId: { id: item.id, congregationId } }
  await db.item.update({
    where,
    data: {
      presetId: preset.id,
      speakerLabel: preset.speakerLabel,
      readerLabel: preset.readerLabel,
      allowExternalSpeaker: preset.allowExternalSpeaker,
      ...(options.clearPeople
        ? { assigneeId: null, assistantId: null, externalSpeakerId: null, hasConflict: false }
        : {}),
    },
  })
  if (options.clearPeople) {
    await db.itemRoom.updateMany({
      where: { itemId: item.id, congregationId },
      data: { assigneeId: null, assistantId: null, externalSpeakerId: null, hasConflict: false },
    })
  }
}

/**
 * Gives a template's part the type an untyped part made from it took from the workbook, so the next meetings made from
 * the template come typed and are placed without asking (the user's choice). A template part that has a type keeps it.
 */
export async function typeTemplatePart(ctx: ApplyContext, templateItemId: number | null, preset: PresetRow) {
  if (templateItemId == null) return 0
  const { count } = await ctx.db.templateItem.updateMany({
    where: { id: templateItemId, congregationId: ctx.congregationId, presetId: null },
    data: {
      presetId: preset.id,
      speakerLabel: preset.speakerLabel,
      readerLabel: preset.readerLabel,
      allowExternalSpeaker: preset.allowExternalSpeaker,
    },
  })
  return count
}

/** Removes a part: its holders are told first (the notice reads the item), then it goes with its waiting notices. */
export async function removeItem(ctx: ApplyContext, item: ProgrammeItem): Promise<void> {
  await tellHolders(ctx, item)
  await deletePartAssignment(ctx.db, item.id, ctx.congregationId)
}

/**
 * Adds a part after the item `order` places it at: the copy of `root` (its section, track, allowed roles and rooms,
 * without anyone in them), with the workbook part's name, topic, length and type. Returns its id.
 */
export async function addItem(
  ctx: ApplyContext,
  root: ProgrammeItem,
  spec: { name: string; topic: string; durationMin: number; preset: PresetRow; order: number },
): Promise<number> {
  const { db, congregationId, actorId } = ctx
  const allowedSpeakerRoleIds = await getPartAssignmentAllowedRoleIds(db, root.id, 'speaker', congregationId)
  const allowedReaderRoleIds = await getPartAssignmentAllowedRoleIds(db, root.id, 'reader', congregationId)
  const created = await addPartAssignment(
    db,
    {
      eventId: ctx.event.id,
      name: spec.name,
      section: root.section,
      track: root.track,
      trackOrder: root.trackOrder,
      order: spec.order,
      durationMin: spec.durationMin,
      allowExternalSpeaker: spec.preset.allowExternalSpeaker,
      speakerLabel: spec.preset.speakerLabel,
      readerLabel: spec.preset.readerLabel,
      presetId: spec.preset.id,
      allowedSpeakerRoleIds,
      allowedReaderRoleIds,
      congregationId,
    },
    actorId,
  )
  await db.item.update({
    where: { id_congregationId: { id: created.id, congregationId } },
    data: { topic: spec.topic },
  })
  // The main room comes from the item's trigger; the copy's other rooms are the root's.
  if (root.roomIds.length > 0) {
    await db.itemRoom.createMany({
      data: root.roomIds.map(roomId => ({ itemId: created.id, roomId, congregationId })),
      skipDuplicates: true,
    })
  }
  return created.id
}
