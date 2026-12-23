// Public client-safe surface of the events feature.

export {
  MANAGED_ROLE_SLOTS_FIELD,
  type PartRoleSlot,
  partAllowedRolesToWrite,
} from './model/allowed-roles-write'
export { ASSIGNEE_TEXT_MAX, cleanAssigneeText } from './model/assignee-text'
export {
  ATTENDANCE_KINDS,
  AttendanceKind,
  countsInAverages,
  defaultAttendanceKind,
  isAttendanceKind,
  isMidweekEvent,
  parseAttendanceKind,
} from './model/attendance-kind.type'
export { type Audience, FOR_EVERYONE } from './model/audience'
export { type AudienceChoices, readAudienceField } from './model/audience-form'
export { dayLabel, dayLabelShort, dayNameInSentence } from './model/day-label'
export {
  DUTY_HELD_FOR,
  DUTY_HOLDER_SELECT,
  type DutyHolder,
  dutyHolderLabel,
  withHolder,
} from './model/duty-holder'
export { type ProgrammeTemplateCounts, programmeTemplate } from './model/empty-meetings'
export { eventDatesOf, formatEventWhen, MAX_KIND_DAYS } from './model/event-days'
export { EVENT_FORMATS, type EventFormatValue, isEventFormat } from './model/event-format.type'
export { EVENT_ORIGINS, EventOrigin, isEventOrigin } from './model/event-origin.type'
export { EventStatus } from './model/event-status.type'
export { EventTemplateKey, isSystemTemplate, SYSTEM_TEMPLATE_KEYS } from './model/event-template.type'
export { groupPartsBySlot } from './model/group-parts-by-slot'
export type { KindDeletion } from './model/kind-deletion.type'
export {
  type AnswerRefusal,
  checkTextAnswer,
  cleanOptions,
  type EventFieldValue,
  FIELD_NAME_MAX,
  FIELD_VALUE_MAX,
  isKindFieldType,
  isLocalDay,
  isOptionTooLong,
  KIND_FIELD_TYPES,
  type KindField,
  type KindFieldType,
  normalisedLine,
} from './model/kind-field.type'
export { closestOn, type HabitRule, hoursOn, type KindHabit, kindHabit } from './model/kind-habit'
export { type ListPeriod, listPeriod, type PeriodPreset, selectedPreset } from './model/list-period'
export type { MemberAssignment } from './model/member-engagement.type'
export { resolvePartCapability } from './model/part-capability'
export { type PartPlaces, type PartRoom, roomLabel } from './model/part-places'
export { PartPresetKey, PartPresetScope } from './model/part-preset.type'
export {
  hasPartPresetShareMessage,
  partPresetName,
  partPresetReaderLabel,
  partPresetShareMessage,
  partPresetSpeakerLabel,
} from './model/part-preset-defaults'
export {
  asItsMainRoom,
  heldBy,
  type ItemWithRooms,
  itemsPerRoom,
  type PartInRooms,
  partsInRooms,
  type RoomLine,
} from './model/part-rooms'
export {
  groupProgrammeParts,
  type ProgrammePartLike,
  type ProgrammeSectionGroup,
  type ProgrammeTrackGroup,
  sectionDurationMin,
  summarizeDurations,
} from './model/programme-grouping'
export {
  type AssignKind,
  assignKey,
  type ConflictAction,
  conflictAction,
  type ReassignRights,
  reassignHref,
} from './model/reassign'
export type { KindRecurrence } from './model/recurrence-rule'
export {
  findResponsible,
  RESPONSIBILITY_SCOPES,
  ResponsibilityScope,
} from './model/responsibility-scope.type'
export { isRotation, type Rotation, type RuleEntry, shiftOneTurn, turnAt, weekIndex } from './model/rule-rotation'
export {
  answersIn,
  answersOn,
  assigneesOn,
  holderOfColumns,
  holdersOf,
  isHolderAllowed,
  personOf,
  type ResolvedAnswers,
  type ResolvedAssignees,
  type RuleAnswers,
  type RuleAssignees,
  type RuleHolder,
  readRuleAnswers,
  readRuleAssignees,
  ruleHolderOf,
  sameHolder,
  storedRuleAnswers,
  storedRuleAssignees,
} from './model/rule-values'
export {
  isScheduleKind,
  itemStatusFor,
  ScheduleKind,
  ScheduleStatus,
  UNNAMED_SCHEDULE_KEY,
} from './model/schedule.type'
export { sectionColor, sectionIcon } from './model/section-style'
export { seededHours } from './model/seed-templates.data'
export {
  findUnknownVariables,
  renderShareMessage,
  SHARE_VARIABLES,
  type ShareMessageContext,
  type ShareVariable,
} from './model/share-message'
export type { UserConflictInRange } from './model/user-conflict.type'
export { COUNTED_EVENT, COUNTED_KIND, eventShowsSchedules, SHOWN_ON_SCHEDULES, VISIBLE_ITEM } from './model/visibility'
export { dutyHoldersFields, readDutyHolders } from './schemas/duty-holders.schema'
export { type PartPresetFormValues, partPresetSchema } from './schemas/part-preset.schema'
export { AudienceField } from './ui/AudienceField'
export { FieldError } from './ui/creation/creation-fields'
export { DayOffConflictModal } from './ui/DayOffConflictModal'
export { dutyHolderTags } from './ui/duty-holder-tags'
export {
  EventProgrammePanel,
  type PartAssignment,
  reorderPartIds,
} from './ui/EventProgrammePanel'
export { EventServicesPanel, type ServicePartAssignment } from './ui/EventServicesPanel'
export { InlineDeleteDialog } from './ui/InlineDeleteDialog'
export { PART_FORM_ID, type PartData, PartEditor, type PartPresetOption, partEditorCopy } from './ui/PartEditor'
export { PartEditSheet } from './ui/PartEditSheet'
export { PartPresetForm } from './ui/PartPresetForm'
export { PartPresetSummary } from './ui/PartPresetSummary'
export { formatDay, PeriodMenu } from './ui/PeriodMenu'
export { SectionHeading, TrackHeading } from './ui/ProgrammeHeadings'
export { durationLabel, ProgrammeSectionHead, ProgrammeTrackHead } from './ui/ProgrammeRows'
export { conflictsInWeek, matchesName, type PeriodWeek, periodWeeks, weekOf } from './ui/period-weeks'
export { SERVICE_FORM_ID, ServiceEditor, serviceEditorCopy } from './ui/ServiceEditor'
export { ServiceEditSheet } from './ui/ServiceEditSheet'
export { SortableRow } from './ui/SortableRow'
export { WeeksHint } from './ui/WeeksHint'
