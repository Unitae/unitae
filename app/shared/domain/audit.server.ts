import type { TransactionClient } from '~/shared/infra/db.server'
import { unscopedDb } from '~/shared/infra/db.server'
import logger from '~/shared/infra/logger.server'

export const AuditAction = {
  // Authentication
  UserLogin: 'user.login',
  UserLoginFailed: 'user.login.failed',
  UserLogout: 'user.logout',
  // An account signing out its other devices from « Mon compte › Sécurité ».
  UserSessionsEnded: 'user.sessions.ended',

  // Two-factor authentication
  TwoFactorEnabled: 'two_factor.enabled',
  TwoFactorDisabled: 'two_factor.disabled',
  TwoFactorChallengeFailed: 'two_factor.challenge.failed',
  TwoFactorReset: 'two_factor.reset',

  // User management
  UserCreated: 'user.created',
  UserUpdated: 'user.updated',
  UserAnonymized: 'user.anonymized',
  RetentionAutoAnonymized: 'retention.auto_anonymized',
  UserPermissionsChanged: 'user.permissions.changed',
  RoleAssignmentsSynced: 'role.assignments.synced',
  UserRoleAssignmentChanged: 'user.role_assignment.changed',
  // An account choosing its own interface language, or going back to its congregation's.
  UserLocaleChanged: 'user.locale.changed',
  // An account closing the dashboard's "Premiers pas" checklist for good.
  OnboardingDismissed: 'user.onboarding.dismissed',

  // Roles
  RoleCreated: 'role.created',
  RoleUpdated: 'role.updated',
  RoleDeleted: 'role.deleted',
  // Organigram: a role joining/leaving the chart, moving, or being reordered. Seating a person
  // is a role assignment and stays under UserRoleAssignmentChanged.
  OrganigramChanged: 'organigram.changed',
  RolePermissionChanged: 'role.permission.changed',
  // Written once per congregation by 20260826000000_drop_direct_user_permissions,
  // not by any service. Declared here so the action string has a code-side home
  // and the audit viewer can label it.
  DirectPermissionGrantsMigrated: 'permission.direct_grants_migrated',
  PartAllowedRolesChanged: 'part.allowed_roles.changed',
  // Programme templates
  TemplateCreated: 'event_template.created',
  TemplateUpdated: 'event_template.updated',
  TemplateDeleted: 'event_template.deleted',
  TemplateDuplicated: 'event_template.duplicated',
  TemplateScheduleTemplatesChanged: 'event_template.schedule_templates.changed',
  TemplateFieldsChanged: 'event_template.fields.changed',
  TemplateResponsiblesChanged: 'event_template.responsibles.changed',
  ServicePartAllowedRolesChanged: 'service_role.allowed_roles.changed',
  ScheduleTemplateCreated: 'schedule_template.created',
  ScheduleTemplateUpdated: 'schedule_template.updated',
  ScheduleTemplateDeleted: 'schedule_template.deleted',
  PartPresetCreated: 'part_preset.created',
  PartPresetUpdated: 'part_preset.updated',
  PartPresetDeleted: 'part_preset.deleted',

  // Data export
  UserDataExported: 'user.data.exported',

  // Consent
  ConsentGranted: 'consent.granted',
  ConsentWithdrawn: 'consent.withdrawn',

  // Password
  PasswordChanged: 'password.changed',
  PasswordResetRequested: 'password.reset.requested',

  // Calendar feed
  CalendarFeedTokenCreated: 'calendar_feed.token.created',
  CalendarFeedTokenRevoked: 'calendar_feed.token.revoked',

  // Board
  BoardReadStatusViewed: 'board.read_status.viewed',
  BoardDocumentCreated: 'board.document.created',
  BoardDocumentUpdated: 'board.document.updated',
  BoardDocumentDeleted: 'board.document.deleted',
  BoardDynamicDocumentCreated: 'board.dynamic_document.created',
  BoardDynamicDocumentUpdated: 'board.dynamic_document.updated',
  BoardSectionCreated: 'board.section.created',
  BoardSectionUpdated: 'board.section.updated',
  BoardSectionVisibilityChanged: 'board.section.visibility.changed',
  BoardSectionDeleted: 'board.section.deleted',

  // Territories
  TerritoryCreated: 'territory.created',
  TerritoryUpdated: 'territory.updated',
  TerritoryDeleted: 'territory.deleted',
  TerritoryKindCreated: 'territory_kind.created',
  TerritoryKindUpdated: 'territory_kind.updated',
  // A type removed with its territories, their attributions and its surveyed entrances, each counted.
  TerritoryKindRemoved: 'territory_kind.removed',
  TerritoryKindAllowedRolesChanged: 'territory_kind.allowed_roles.changed',
  TerritoryKindModeChanged: 'territory_kind.mode.changed',
  EntranceReassigned: 'entrance.reassigned',
  TerritoryZoneEntrancesChanged: 'territory.zone_entrances.changed',
  // Buildings joined or left a shared residential entrance.
  BuildingEntranceSharingChanged: 'building.entrance_sharing.changed',
  BuildingProspectionUpdated: 'building.prospection.updated',
  // A building's own record, as the prospection pages edit it.
  BuildingCreated: 'building.created',
  BuildingUpdated: 'building.updated',
  BuildingDeleted: 'building.deleted',
  BuildingActiveChanged: 'building.active.changed',
  BuildingNotesUpdated: 'building.notes.updated',
  // The address sync, once per run: who started it, how it ended.
  BuildingSyncStarted: 'building.sync.started',
  BuildingSyncCompleted: 'building.sync.completed',
  BuildingSyncFailed: 'building.sync.failed',
  // Several at once, from « Manquants ».
  BuildingsDeactivated: 'buildings.deactivated',

  // Attributions
  AttributionCreated: 'attribution.created',
  AttributionUpdated: 'attribution.updated',
  AttributionDeleted: 'attribution.deleted',
  AttributionPaused: 'attribution.paused',
  AttributionResumed: 'attribution.resumed',

  // Publishing campaigns
  CampaignCreated: 'campaign.created',
  CampaignUpdated: 'campaign.updated',
  CampaignDeleted: 'campaign.deleted',
  CampaignActivated: 'campaign.activated',
  CampaignEnded: 'campaign.ended',

  // Publishers
  PublisherCreated: 'publisher.created',
  PublisherUpdated: 'publisher.updated',
  PublisherStatusChanged: 'publisher.status.changed',
  PublisherGroupCreated: 'publisher.group.created',
  PublisherGroupUpdated: 'publisher.group.updated',
  // A member put in a field service group, moved to another, or taken out of every group.
  PublisherGroupMembershipChanged: 'publisher.group.membership_changed',
  // The last pastoral visit date recorded, changed or cleared (only the latest date is kept).
  PastoralVisitRecorded: 'publisher.pastoral_visit.recorded',
  PublisherGroupDeleted: 'publisher.group.deleted',
  PublisherActivityCreated: 'publisher.activity.created',
  PublisherActivityUpdated: 'publisher.activity.updated',
  PublisherActivityDeleted: 'publisher.activity.deleted',
  EmergencyInfoUpdated: 'emergency_info.updated',

  // Pioneer goals
  PioneerGoalUpdated: 'pioneer_goal.updated',
  // A goal set back to its default: the congregation's own goal for that type is dropped.
  PioneerGoalReset: 'pioneer_goal.reset',

  // Pioneer enrolment
  PioneerEnrolled: 'pioneer_enrolment.created',
  PioneerEnrolmentUpdated: 'pioneer_enrolment.updated',
  PioneerEnrolmentEnded: 'pioneer_enrolment.ended',
  PioneerEnrolmentDeleted: 'pioneer_enrolment.deleted',

  // Member lifecycle
  MemberLeft: 'member.left',
  MemberReturned: 'member.returned',
  PublisherInactivated: 'publisher.inactivated',
  PublisherInactiveMonthChanged: 'publisher.inactive_month_changed',
  PublisherReactivated: 'publisher.reactivated',

  // Account / Member linking
  AccountLinkedToMember: 'account.linked_to_member',
  AccountUnlinkedFromMember: 'account.unlinked_from_member',
  AccountDeleted: 'account.deleted',

  // Congregation settings
  CongregationSettingsUpdated: 'congregation.settings.updated',
  TerritorySettingsUpdated: 'territory.settings.updated',

  // Data transfer
  CongregationExported: 'congregation.exported',
  CongregationImported: 'congregation.imported',

  // Territory card overlays
  CardOverlayCreated: 'card_overlay.created',
  CardOverlayUpdated: 'card_overlay.updated',
  CardOverlayDeleted: 'card_overlay.deleted',

  // Territory perimeter
  PerimeterUpdated: 'perimeter.updated',
  PerimeterCleared: 'perimeter.cleared',

  // External speakers
  ExternalSpeakerCreated: 'external_speaker.created',
  ExternalSpeakerUpdated: 'external_speaker.updated',
  ExternalSpeakerArchived: 'external_speaker.archived',
  ExternalSpeakerUnarchived: 'external_speaker.unarchived',
  ExternalSpeakerDeleted: 'external_speaker.deleted',
  SpeakerCongregationCreated: 'speaker_congregation.created',
  SpeakerCongregationUpdated: 'speaker_congregation.updated',
  SpeakerCongregationDeleted: 'speaker_congregation.deleted',
  SpeakerListUpdated: 'speaker_congregation.list_updated',
  // The midweek workbook kept for its weeks; saving the same issue again replaces it.
  WorkbookSaved: 'workbook.saved',
  // A validated workbook proposal applied to a midweek programme: its counts, the week and the issue.
  WorkbookApplied: 'workbook.applied',
  OurSpeakerUpdated: 'our_speaker.updated',
  OurSpeakerListSent: 'our_speaker_list.sent',
  AttendanceRecorded: 'attendance.recorded',
  AttendanceCorrected: 'attendance.corrected',
  ProgrammeRemoved: 'event.programme_removed',
  RecurringEventsCreated: 'event.recurring_created',
  RecurringEventsMoved: 'event.recurring_moved',
  RecurrenceRuleCreated: 'recurrence_rule.created',
  RecurrenceRuleUpdated: 'recurrence_rule.updated',
  RecurrenceRuleEnded: 'recurrence_rule.ended',
  RecurrenceRuleDeleted: 'recurrence_rule.deleted',

  // Programme events
  EventCreated: 'event.created',
  EventReleased: 'event.released',
  EventUnreleased: 'event.unreleased',
  EventKindChanged: 'event.kind_changed',
  SchedulePublished: 'schedule.published',
  ScheduleUnpublished: 'schedule.unpublished',
  ScheduleAdded: 'schedule.added',
  ScheduleRenamed: 'schedule.renamed',
  ScheduleRoomsChanged: 'schedule.rooms_changed',
  ScheduleDeleted: 'schedule.deleted',
  EventDeleted: 'event.deleted',
  EventUpdated: 'event.updated',
  EventFieldValuesChanged: 'event.field_values.changed',
  // A person given a part or a duty, or taken off one, by hand. Never the job's giving of a repetition's values.
  EventAssignmentAssigned: 'event.assignment.assigned',
  EventAssignmentUnassigned: 'event.assignment.unassigned',

  // Absences
  DayOffCreated: 'day_off.created',
  DayOffDeleted: 'day_off.deleted',
} as const

export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction]

interface AuditEntry {
  action: AuditAction
  congregationId: number
  actorId?: number
  actorEmail?: string
  entityType?: string
  entityId?: number
  metadata?: Record<string, unknown>
}

const pendingAuditWrites = new Set<Promise<unknown>>()

/**
 * Enregistre un evenement dans le journal d'audit.
 * Utilise unscopedDb pour ecrire sans contexte RLS (l'audit est transversal).
 * Ne lance jamais d'exception — les erreurs d'audit ne doivent pas bloquer les operations.
 */
export function audit(entry: AuditEntry): void {
  const promise = unscopedDb.auditLog
    .create({
      data: {
        action: entry.action,
        congregationId: entry.congregationId,
        actorId: entry.actorId ?? null,
        actorEmail: entry.actorEmail ?? null,
        entityType: entry.entityType ?? null,
        entityId: entry.entityId ?? null,
        metadata: entry.metadata ? JSON.stringify(entry.metadata) : null,
      },
    })
    .catch(error => {
      logger.error('Failed to write audit log', { error, auditAction: entry.action })
    })
    .finally(() => {
      pendingAuditWrites.delete(promise)
    })
  pendingAuditWrites.add(promise)
}

/**
 * Awaits all fire-and-forget `audit` writes started so far. Test-only — production code
 * intentionally lets audit writes settle in the background.
 */
export async function flushPendingAuditWrites(): Promise<void> {
  await Promise.all(pendingAuditWrites)
}

/**
 * Enregistre un evenement d'audit dans une transaction existante.
 */
export function auditInTransaction(tx: TransactionClient, entry: AuditEntry) {
  return tx.auditLog.create({
    data: {
      action: entry.action,
      congregationId: entry.congregationId,
      actorId: entry.actorId ?? null,
      actorEmail: entry.actorEmail ?? null,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      metadata: entry.metadata ? JSON.stringify(entry.metadata) : null,
    },
  })
}
