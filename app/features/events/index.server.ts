// Public server-only surface of the events feature.

export { releaseAccountEvents } from './server/account-events.server'
export { DUTY_SLOT, ITEM_SLOT, kindOfSlot, type PartRoleKind } from './server/allowed-roles.server'
export { audienceChoices } from './server/audience-choices.queries'
export { createScheduleTemplate } from './server/create-schedule-template.server'
export { deleteEvent } from './server/delete-events.server'
export { deleteScheduleTemplate } from './server/delete-schedule-template.server'
export { deleteTemplate } from './server/delete-template.server'
export { duplicateScheduleTemplate } from './server/duplicate-schedule-template.server'
export { duplicateTemplate } from './server/duplicate-template.server'
export {
  audienceOf,
  audienceRefusalMessage,
  newAudience,
  setKindAudience,
  writeAudience,
} from './server/event-audience.server'
export {
  type FieldAnswer,
  type FieldAnswerRefusal,
  setEventFieldValues,
} from './server/event-field-values.server'
export {
  getTemplateById,
  getTemplates,
  updateTemplate,
} from './server/event-templates.server'
export {
  type EventViewer,
  eventViewer,
  eventViewerOf,
  NO_ACCOUNT,
  seenBy,
  seenEventIds,
  shownOnSchedules,
} from './server/event-visibility.server'
export {
  postedIdOf,
  type TemplateItemOf,
  templateItemBelongsToTemplate,
  templateOfItem,
} from './server/events-auth.server'
export { lockTemplates } from './server/give-programme.server'
export {
  asEventPart,
  asEventServicePart,
  ITEM_KIND,
  ITEM_TIE_BREAK,
  MIXED_ITEM_ORDER,
  PART_ITEM_ORDER,
  PART_ITEMS,
  PART_ITEMS_BY_DATE,
  publicItemId,
  SCHEDULED_ITEMS,
  SERVICE_ITEM_ORDER,
  SERVICE_ITEMS,
  SERVICE_ITEMS_BY_DATE,
  splitItems,
} from './server/item-projection.server'
export { ITEM_ROOMS, PART_CONFLICT_OF, PART_HELD_BY } from './server/item-rooms.queries'
export { kindDeletion } from './server/kind-deletion.queries'
export {
  type KindDurationRefusal,
  MAX_KIND_DAYS,
  setKindDuration,
} from './server/kind-duration.server'
export {
  type EventFact,
  eventFactsOf,
  eventFieldForm,
  eventFieldValuesOf,
  kindFieldsOf,
} from './server/kind-fields.queries'
export {
  createKindField,
  deleteKindField,
  type KindFieldRefusal,
  orderKindFields,
  updateKindField,
} from './server/kind-fields.server'
export { kindHabits } from './server/kind-habit.queries'
export { type KindResponsibleRefusal, setEventKindResponsible } from './server/kind-responsible.server'
export {
  type AddKindScheduleTemplateRefusal,
  addKindScheduleTemplate,
  orderKindScheduleTemplates,
  removeKindScheduleTemplate,
  setKindScheduleTemplateInForm,
} from './server/kind-schedule-templates.server'
export { listUserConflictsInRange, type UserConflictInRange } from './server/list-user-conflicts-in-range.server'
export {
  findLastAssignmentsForMembers,
  findNextAbsencesForMembers,
  findUpcomingAbsencesForMember,
  findUpcomingAssignmentsForMember,
  type LastAssignment,
  type NextAbsence,
} from './server/member-engagement.queries'
export { eventsNotifications } from './server/notifications.server'
export { getPartPresetById, listPartPresets, listPartPresetsForSettings } from './server/part-presets.queries'
export { createPartPreset, deletePartPreset, updatePartPreset } from './server/part-presets.server'
export { clearPartPeopleOnItems } from './server/part-room-writes.server'
export { cancelNoticesOfGroup } from './server/pending-notices.server'
export {
  type CreationContext,
  ProgrammeExistsError,
  refuseSecondOnDay,
  refuseWrongHours,
} from './server/programme-creation.server'
export { answersForProgrammesOf, responsibilitiesOf } from './server/programme-responsibilities-of.server'
export { reanchorEmptyMeetings } from './server/reanchor-meetings.server'
export { extendRecurringEvents, syncRecurringKinds } from './server/recurring-events.server'
export { refreshConflictFlags } from './server/refresh-conflict-flags.server'
export { reorderTemplateServices } from './server/reorder-services.server'
export { resolveExternalSpeakerCadence } from './server/resolve-external-speaker-cadence.server'
export {
  answersForASchedule,
  canChangeEventsOfKind,
  canEditKindSettings,
  canEditProgrammeSchedules,
  canFillSchedule,
  responsibleKindIds,
} from './server/schedule-rights.server'
export {
  listScheduleTemplatesForSettings,
  type ScheduleTemplateSetting,
} from './server/schedule-template-settings.queries'
export { updateScheduleTemplate } from './server/schedule-template-settings.server'
export {
  applyKindResponsibles,
  ensureKindScheduleTemplate,
  type KindResponsibleRoles,
} from './server/schedule-templates.server'
export { restoredScheduleOf } from './server/schedules.server'
export { PART_PRESET_COUNT, seedDefaultPartPresets } from './server/seed-part-presets.server'
export { seedDefaultTemplates } from './server/seed-templates.server'
export { asSystemContent } from './server/system-content.server'
export {
  partRoomsOf,
  TEMPLATE_ITEM_SELECT,
  TEMPLATE_PART_ITEMS,
  TEMPLATE_SERVICE_ITEMS,
  type TemplateItemRow,
  type TemplatePartRead,
  type TemplateServiceRead,
  templatePartsOf,
  templateServicesOf,
} from './server/template-item-reads.server'
export {
  deleteTemplatePart,
  deleteTemplateServicePart,
  reorderTemplateParts,
  upsertTemplatePart,
  upsertTemplateServicePart,
} from './server/template-items.server'
export { type ItemOwner, ownerWhere } from './server/template-owner'
export {
  addTemplateRoom,
  deleteTemplateRoom,
  type RoomAdd,
  renameTemplateRoom,
  reorderTemplateRooms,
  setTemplatePartRooms,
} from './server/template-rooms.server'
export {
  makeRoomAtTemplateOrder,
  orderAtEndOf,
  placeExists,
  renameTemplateSection,
  templatePartPlace,
} from './server/template-sections.server'
export { UNTOUCHED_EVENT } from './server/untouched-event-filter'
