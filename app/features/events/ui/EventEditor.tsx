import type { DragEndEvent } from '@dnd-kit/core'
import { SidePanel } from '@unitae/ui'
import { CalendarDays, Eye } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useFetcher } from 'react-router'
import { ScheduleKind } from '~/features/events/model/schedule.type'
import type { WorkbookPanelState } from '~/features/events/model/workbook-planning.type'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { RoleOption } from '~/shared/types/role'
import { Button } from '~/shared/ui/button'
import { useCloseOnSave } from '~/shared/ui/hooks/use-close-on-save'
import { useSideEditor } from '~/shared/ui/hooks/use-side-editor'
import { useUnsavedChanges } from '~/shared/ui/hooks/use-unsaved-changes'
import { PageHeader } from '~/shared/ui/PageHeader'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { DiscardChangesDialog, UnsavedChangesDialog } from '~/shared/ui/UnsavedChangesDialog'
import { formatEventDate } from '~/shared/utils/event-time'
import { cn } from '~/shared/utils/utils'
import type { EventFieldFormData } from './EventFieldInputs'
import { type AudienceForm, EventInfoPanel, type EventOrigin } from './EventInfoPanel'
import { EventProgrammePanel, type PartAssignment, reorderPartIds } from './EventProgrammePanel'
import { EventServicesPanel, type ServicePartAssignment } from './EventServicesPanel'
import { type InFormData, InFormSchedules } from './InFormSchedules'
import { InlineDeleteDialog } from './InlineDeleteDialog'
import { MeetingRoomsBlock } from './MeetingRoomsBlock'
import {
  PART_FORM_ID,
  type PartData,
  PartEditor,
  type PartEditorProps,
  type PartPresetOption,
  partEditorCopy,
} from './PartEditor'
import { PartEditSheet } from './PartEditSheet'
import { scheduleTitle } from './ScheduleHeading'
import { SERVICE_FORM_ID, ServiceEditor, serviceEditorCopy } from './ServiceEditor'
import { ServiceEditSheet } from './ServiceEditSheet'
import { WorkbookProgramme } from './WorkbookProgramme'

interface EventEditorProps {
  event: {
    id: number
    name: string
    startDate: Date | string
    endDate: Date | string
    /** Whole days: the subtitle reads its first and last day. */
    allDay?: boolean
    eventParts: (PartAssignment & Pick<PartData, 'speakerLabel' | 'readerLabel'>)[]
    eventServiceParts: ServicePartAssignment[]
    schedules: { id: number; kind: string }[]
  }
  roles: RoleOption[]
  presets: PartPresetOption[]
  sectionSuggestions: string[]
  trackSuggestions: string[]
  /** The programme's rooms, for « Où » on its parts (design « TourA-Salles-Planning »). */
  meetingRooms?: PartEditorProps['meetingRooms']
  timezone: string
  /** Links to the programmes follow their own guard: a template responsible may lack it. */
  canViewPrograms: boolean
  /** Whether the caller may fill the programme and the duties: each section is read-only otherwise. */
  canFillParts: boolean
  canFillServices: boolean
  /** What the workbook offers for a midweek programme, on « Modifier le planning ». */
  workbook?: WorkbookPanelState
  /** « Modifier le planning »: the one schedule this page edits, without the meeting's own fields. */
  focus?: { id: number; kind: ScheduleKind; name: string | null }
  /** The kind's questions and the event's answers, on « Modifier la réunion ». */
  fieldForm?: EventFieldFormData
  /** Who it is for and what « Pour qui » offers, on « Modifier la réunion »; none for a kind counted. */
  audienceForm?: AudienceForm
  /**
   * Its kind's in-form schedules the reader fills, on « Modifier la réunion »: each duty assigned in place. Only
   * the schedules the reader fills are sent, so canFillServices (false there, the event's items being none) never gates
   * them.
   */
  inForm?: InFormData
  /** What its repetition says of it, on « Modifier la réunion » of an event a repetition holds. */
  origin?: EventOrigin
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the page wires three panels, a docked or sheet editor and their guards
export function EventEditor({
  event,
  roles,
  presets,
  sectionSuggestions,
  trackSuggestions,
  meetingRooms,
  timezone,
  canViewPrograms,
  canFillParts,
  canFillServices,
  focus,
  workbook,
  fieldForm,
  audienceForm,
  inForm,
  origin,
}: EventEditorProps) {
  const presetNames = new Map(presets.map(preset => [preset.id, preset.name]))
  const infoFetcher = useFetcher()
  const partFetcher = useFetcher()
  const serviceFetcher = useFetcher()
  const deleteFetcher = useFetcher()
  const reorderFetcher = useFetcher()

  const [deleteTarget, setDeleteTarget] = useState<{ type: 'part' | 'service'; id: number; name: string } | null>(null)
  const [infoDirty, setInfoDirty] = useState(false)
  const { blocker, setDirty } = useUnsavedChanges()

  // Read from the loader data, not kept from the click: a move or a save elsewhere shows up in the editor.
  const panel = useSideEditor<'part' | 'service'>(target =>
    target.kind === 'part'
      ? event.eventParts.some(part => part.id === target.id)
      : event.eventServiceParts.some(service => service.id === target.id),
  )
  const editing = panel.target
  const editingPart = editing?.kind === 'part' ? event.eventParts.find(part => part.id === editing.id) : undefined
  const editingService =
    editing?.kind === 'service' ? event.eventServiceParts.find(service => service.id === editing.id) : undefined

  useEffect(() => setDirty(infoDirty || panel.dirty), [infoDirty, panel.dirty, setDirty])

  useCloseOnSave(partFetcher, panel.close)
  useCloseOnSave(serviceFetcher, panel.close)

  function handlePartDragEnd(dragEvent: DragEndEvent) {
    if (!dragEvent.over) return
    const ids = event.eventParts.map(part => part.id)
    const reordered = reorderPartIds(ids, Number(dragEvent.active.id), Number(dragEvent.over.id))
    if (reordered === ids) return
    reorderFetcher.submit(
      { itemIds: reordered },
      { method: 'POST', action: `/programs/events/${event.id}/reorder-parts`, encType: 'application/json' },
    )
  }

  function handleServiceDragEnd(dragEvent: DragEndEvent) {
    if (!dragEvent.over) return
    // The section shown: a responsible of one duties schedule may move its services, not another schedule's.
    const ids = focusedServices.map(service => service.id)
    const reordered = reorderPartIds(ids, Number(dragEvent.active.id), Number(dragEvent.over.id))
    if (reordered === ids) return
    reorderFetcher.submit(
      { itemIds: reordered },
      { method: 'POST', action: `/programs/events/${event.id}/reorder-services`, encType: 'application/json' },
    )
  }

  function handleDelete() {
    if (!deleteTarget) return
    const formData = new FormData()
    if (deleteTarget.type === 'part') {
      formData.set('intent', 'delete-part')
      formData.set('partItemId', String(deleteTarget.id))
    } else {
      formData.set('intent', 'delete-service')
      formData.set('serviceItemId', String(deleteTarget.id))
    }
    if (editing?.kind === deleteTarget.type && editing.id === deleteTarget.id) panel.close()
    deleteFetcher.submit(formData, { method: 'post' })
    setDeleteTarget(null)
  }

  const programmeId = event.schedules.find(schedule => schedule.kind === ScheduleKind.Programme)?.id ?? null
  const partEditor = {
    mode: 'event' as const,
    fetcher: partFetcher,
    part: editingPart ?? null,
    defaultOrder: event.eventParts.length + 1,
    roles,
    presets,
    sectionSuggestions,
    trackSuggestions,
    meetingRooms,
  }
  // A new service goes into the duties schedule this page is for (a meeting may hold several).
  const focusedDuties = focus?.kind === ScheduleKind.Duty ? focus.id : null
  const serviceEditor = {
    mode: 'event' as const,
    fetcher: serviceFetcher,
    service: editingService ?? null,
    roles,
    scheduleId: focusedDuties,
  }
  const copy =
    editing?.kind === 'service'
      ? serviceEditorCopy('event', editing.id != null)
      : partEditorCopy('event', editing?.id != null)
  // The services of the duties schedule this page is for; one of no schedule (written before schedules) is the first's.
  const firstDuties = event.schedules.find(schedule => schedule.kind === ScheduleKind.Duty)?.id ?? null
  const focusedServices = event.eventServiceParts.filter(
    service => focusedDuties == null || (service.scheduleId ?? firstDuties) === focusedDuties,
  )
  // That schedule's panel alone, on its « Modifier le planning » page; none on « Modifier la réunion ».
  const shows = (kind: ScheduleKind) => focus?.kind === kind
  const dayOf = (instant: Date | string) =>
    formatEventDate(instant, timezone, getLocale(), { weekday: 'long', day: 'numeric', month: 'long' })
  const first = dayOf(event.startDate)
  const last = event.allDay ? dayOf(event.endDate) : first
  const date = last === first ? first : `${first} → ${last}`

  return (
    // The marker lets the app shell stop clipping as a scroll container, so the docked editor can stick.
    <div data-sticky-content="" className={cn(infoDirty && 'pb-20')}>
      <UnsavedChangesDialog blocker={blocker} />
      <PageHeader
        icon={CalendarDays}
        title={focus ? scheduleTitle(focus) : m.programs_edit_event()}
        subtitle={focus ? `${m.programs_schedule_edit()} · ${event.name} · ${date}` : `${event.name} · ${date}`}
        breadcrumbs={[
          { label: m.sidebar_programs(), to: canViewPrograms ? '/programs' : undefined },
          { label: event.name, to: canViewPrograms ? `/programs/events/${event.id}` : undefined },
          { label: focus ? m.programs_schedule_edit() : m.programs_edit_crumb() },
        ]}
        actions={
          canViewPrograms && (
            <Button asChild variant="ghost">
              <Link to={`/programs/events/${event.id}`}>
                <Eye />
                {m.programs_edit_view_event()}
              </Link>
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[3_1_560px] flex-col gap-6">
          {/* « Modifier la réunion »: the meeting's own fields alone; each schedule has its page (the user's choice). */}
          {focus == null && (
            <EventInfoPanel
              event={event}
              timezone={timezone}
              fetcher={infoFetcher}
              onDirtyChange={setInfoDirty}
              fieldForm={fieldForm}
              audienceForm={audienceForm}
              origin={origin}
            />
          )}
          {focus == null && inForm != null && (
            <InFormSchedules eventId={event.id} startDate={event.startDate} timezone={timezone} inForm={inForm} />
          )}
          {shows(ScheduleKind.Programme) && canFillParts && meetingRooms != null && programmeId != null && (
            <MeetingRoomsBlock
              rooms={meetingRooms.rooms}
              parts={event.eventParts}
              published={meetingRooms.published}
              day={formatEventDate(event.startDate, timezone, getLocale(), {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
              })}
              action={`/programs/events/${event.id}/schedules/${programmeId}/rooms`}
            />
          )}
          {shows(ScheduleKind.Programme) && (
            <WorkbookProgramme workbook={workbook} parts={event.eventParts} presetNames={presetNames}>
              <EventProgrammePanel
                parts={event.eventParts}
                presetNames={presetNames}
                selectedId={editing?.kind === 'part' ? editing.id : null}
                dragLocked={panel.dirty}
                onAddPart={trigger => panel.request({ kind: 'part', id: null, trigger })}
                onEditPart={(part, trigger) => panel.request({ kind: 'part', id: part.id, trigger })}
                onDeletePart={target => setDeleteTarget({ type: 'part', ...target })}
                onDragEnd={handlePartDragEnd}
                readOnly={!canFillParts}
              />
            </WorkbookProgramme>
          )}
          {shows(ScheduleKind.Duty) && (
            <EventServicesPanel
              services={focusedServices}
              roles={roles}
              selectedId={editing?.kind === 'service' ? editing.id : null}
              onAddService={trigger => panel.request({ kind: 'service', id: null, trigger })}
              onEditService={(service, trigger) => panel.request({ kind: 'service', id: service.id, trigger })}
              onDeleteService={target => setDeleteTarget({ type: 'service', ...target })}
              onDragEnd={handleServiceDragEnd}
              readOnly={!canFillServices}
            />
          )}
        </div>

        {panel.docked && editing != null && (
          <SidePanel
            key={`${editing.kind}-${editing.id ?? 'new'}`}
            title={copy.title}
            description={copy.description}
            closeLabel={m.common_close()}
            onClose={() => panel.request(null)}
            returnFocus={editing.trigger}
            // Clear of the save bar fixed at the bottom while the event's fields hold changes.
            className={cn(infoDirty && '[--side-panel-bottom:5rem]')}
            footer={
              <>
                <Button type="button" variant="ghost" onClick={panel.close}>
                  {m.common_cancel()}
                </Button>
                <SubmitButton
                  form={editing.kind === 'part' ? PART_FORM_ID : SERVICE_FORM_ID}
                  disabled={(editing.kind === 'part' ? partFetcher : serviceFetcher).state !== 'idle'}
                >
                  {m.common_save()}
                </SubmitButton>
              </>
            }
          >
            {editing.kind === 'part' ? (
              // A move changes the part's order: start again from it rather than save the old one back.
              <PartEditor
                key={`${editingPart?.id ?? 'new'}:${editingPart?.order ?? ''}`}
                {...partEditor}
                formRef={panel.formRef}
              />
            ) : (
              <ServiceEditor key={editingService?.id ?? 'new'} {...serviceEditor} formRef={panel.formRef} />
            )}
          </SidePanel>
        )}
      </div>

      {!panel.docked && (
        <>
          <PartEditSheet
            open={editing?.kind === 'part'}
            onOpenChange={next => !next && panel.close()}
            {...partEditor}
          />
          <ServiceEditSheet
            open={editing?.kind === 'service'}
            onOpenChange={next => !next && panel.close()}
            {...serviceEditor}
          />
        </>
      )}

      <DiscardChangesDialog
        {...panel.discard}
        description={m.common_discard_changes_description()}
        discardLabel={m.common_discard_changes_confirm()}
      />

      <InlineDeleteDialog
        open={deleteTarget != null}
        onOpenChange={next => {
          if (!next) setDeleteTarget(null)
        }}
        itemName={deleteTarget?.name ?? ''}
        onConfirm={handleDelete}
        isDeleting={deleteFetcher.state !== 'idle'}
      />
    </div>
  )
}
