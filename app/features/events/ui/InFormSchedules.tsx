import { FormSection } from '@unitae/ui'
import { useState } from 'react'
import { useFetcher } from 'react-router'
import { type DutyGroup, dutyHolderLabel } from '~/features/events/model/duty-holder'
import * as m from '~/i18n/paraglide/messages'
import type { PersonOption } from './AssignPartEditor'
import { AssignServiceSheet } from './AssignServiceSheet'
import { assignEditors } from './assign-editors'
import type { AssignedService } from './EventServiceAssignmentsPanel'
import { personName } from './PersonCell'

/**
 * Its kind's in-form schedules the reader fills (D59), as « Modifier la réunion » receives them: each titled by its own
 * name or its template's, each duty in its schedule (one written before schedules in the first duties schedule).
 */
export interface InFormData {
  schedules: { id: number; name: string | null }[]
  services: AssignedService[]
  users: PersonOption[]
  serviceCandidates: Record<number, number[]>
  dutyGroups: DutyGroup[]
}

/**
 * The duties of each in-form schedule (D33, D59: « Conducteur(s) »), on « Modifier la réunion »: one section per
 * schedule, each duty a row whose person is picked in the same sheet as on the event's page, saved there and then
 * through its route (assign-service), with its notices, conflicts and history.
 */
export function InFormSchedules({
  eventId,
  startDate,
  timezone,
  inForm,
}: {
  eventId: number
  startDate: Date | string
  timezone: string
  inForm: InFormData
}) {
  const fetcher = useFetcher()
  const [openId, setOpenId] = useState<number | null>(null)
  const open = inForm.services.find(service => service.id === openId)
  const { serviceEditor } = assignEditors({
    eventId,
    startDate,
    timezone,
    users: inForm.users,
    partCandidates: {},
    serviceCandidates: inForm.serviceCandidates,
    externalSpeakers: [],
    dutyGroups: inForm.dutyGroups,
    partId: undefined,
    serviceId: open?.id,
    partFetcher: fetcher,
    serviceFetcher: fetcher,
  })

  return (
    <>
      {inForm.schedules.map(schedule => {
        const duties = inForm.services.filter(service => service.scheduleId === schedule.id)
        const title = schedule.name ?? m.programs_view_services()
        return (
          <FormSection key={schedule.id} title={title} description={m.programs_edit_in_form_body()}>
            {duties.length === 0 ? (
              <p className="text-muted-foreground m-0 text-sm">{m.programs_edit_in_form_empty()}</p>
            ) : (
              <ul className="border-border m-0 flex list-none flex-col rounded-md border p-0">
                {duties.map(duty => (
                  <li key={duty.id} className="border-border border-b last:border-b-0">
                    <button
                      type="button"
                      onClick={() => setOpenId(duty.id)}
                      className="hover:bg-hover focus-visible:ring-ring flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-1.5 text-left text-sm transition-colors duration-(--u-duration-fast) outline-none focus-visible:ring-2"
                    >
                      <span className="text-muted-foreground min-w-0 flex-1">{duty.name}</span>
                      {duty.assignee ? (
                        <span>{personName(duty.assignee)}</span>
                      ) : duty.holder ? (
                        <span>{dutyHolderLabel(duty.holder)}</span>
                      ) : (
                        <span className="text-warning-text">{m.programs_view_open()}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </FormSection>
        )
      })}
      <AssignServiceSheet
        open={open != null}
        onOpenChange={next => !next && setOpenId(null)}
        service={open ?? null}
        {...serviceEditor}
      />
    </>
  )
}
