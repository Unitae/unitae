import { UsersRound } from 'lucide-react'
import { useRef, useState } from 'react'
import type { useFetcher } from 'react-router'
import { ASSIGNEE_TEXT_MAX } from '~/features/events/model/assignee-text'
import {
  type DutyGroup,
  type DutyOnPage,
  dutyHolderLabel,
  dutyHolderValue,
  readDutyHolderValue,
} from '~/features/events/model/duty-holder'
import { FieldError } from '~/features/events/ui/creation/creation-fields'
import { PersonFacts } from '~/features/events/ui/PersonFacts'
import { useCandidateFacts } from '~/features/events/ui/use-candidate-facts'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { PersonDropdown } from '~/shared/ui/PersonDropdown'
import type { DropdownExtra, DropdownExtras } from '~/shared/ui/person-dropdown-items'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { cn } from '~/shared/utils/utils'
import type { PersonOption } from './AssignPartEditor'

/** A duty to give, with its group or text and what it allows beside a person. */
export type AssignableService = DutyOnPage & { id: number; name: string; assigneeId: number | null }

export interface AssignServiceEditorProps {
  service: AssignableService
  candidates: PersonOption[]
  /** The groups it may go to, when it allows one (D61). */
  groups: DutyGroup[]
  eventId: number
  fetcher: ReturnType<typeof useFetcher>
  /** The congregation's time zone, for the dates in the facts. */
  timeZone: string
  /** The event's year: dates in it go without theirs. */
  referenceYear: number
  /** Receives the form element, e.g. to count its changes. */
  formRef?: (form: HTMLFormElement | null) => void
  className?: string
}

/** The id of the service assignment form, for a submit button placed outside it. */
export const ASSIGN_SERVICE_FORM_ID = 'assign-service-form'

/** What the picker shows for the duty as it is. */
function pickedOf({ assigneeId, holder }: AssignableService): string {
  if (holder?.kind === 'group') return dutyHolderValue({ kind: 'group', id: holder.id })
  if (holder?.kind === 'text') return dutyHolderValue({ kind: 'text', text: holder.text })
  return dutyHolderValue(assigneeId == null ? { kind: 'none' } : { kind: 'person', id: assigneeId })
}

/**
 * Who does a service (sound, attendants…) at this event: a person, and where the service allows it a group or a text
 * (D61). One it has and no longer allows stays shown until it is given to another. Remount it (a `key`) to start again.
 */
export function AssignServiceEditor({
  service,
  candidates,
  groups,
  eventId,
  fetcher,
  timeZone,
  referenceYear,
  formRef,
  className,
}: AssignServiceEditorProps) {
  const [value, setValue] = useState(() => pickedOf(service))
  // « Choisir dans la liste » goes back to who was chosen there, not to nobody.
  const listed = useRef(readDutyHolderValue(value)?.kind === 'text' ? '' : value)
  const holder = readDutyHolderValue(value) ?? { kind: 'none' as const }
  const text = useRef<HTMLInputElement>(null)
  const { describeMember } = useCandidateFacts({
    eventId,
    timeZone,
    referenceYear,
    slot: { kind: 'service', assignmentId: service.id },
  })

  function choose(next: string) {
    setValue(next)
    if (readDutyHolderValue(next)?.kind !== 'text') {
      listed.current = next
      return
    }
    // « Écrire un texte… »: its field takes the list's place, ready to type.
    requestAnimationFrame(() => text.current?.focus())
  }

  return (
    <fetcher.Form
      id={ASSIGN_SERVICE_FORM_ID}
      ref={formRef}
      method="post"
      action={`/programs/events/${eventId}/assign-service`}
      className={cn('flex flex-col gap-2.5', className)}
    >
      <input type="hidden" name="itemId" value={service.id} />
      {holder.kind === 'text' ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="serviceAssigneeText">{m.programs_assign_service_text_label()}</Label>
          <input type="hidden" name="assigneeId" value={value} />
          <Input
            ref={text}
            id="serviceAssigneeText"
            value={holder.text}
            onChange={event => setValue(dutyHolderValue({ kind: 'text', text: event.target.value }))}
            maxLength={ASSIGNEE_TEXT_MAX}
            required
            aria-describedby="serviceAssigneeText-hint"
          />
          <p id="serviceAssigneeText-hint" className="m-0 text-faint text-xs">
            {m.programs_assign_service_text_hint()}
          </p>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto self-start p-0"
            onClick={() => choose(listed.current)}
          >
            {m.programs_assign_service_choose()}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="serviceAssigneeId">
            {service.allowsGroup || service.allowsText || service.holder
              ? m.programs_assign_service_holder_label()
              : m.programs_assign_service_publisher_label()}
          </Label>
          <PersonDropdown
            id="serviceAssigneeId"
            name="assigneeId"
            people={candidates}
            value={value}
            onValueChange={choose}
            placeholder={m.programs_assign_service_select_publisher()}
            noneLabel={m.programs_assign_service_none()}
            describePerson={describeMember}
            extras={extrasOf(service, groups)}
          />
          {holder.kind === 'group' && (
            <p className="m-0 text-faint text-xs">{m.programs_assign_service_group_hint()}</p>
          )}
        </div>
      )}
      <FieldError messages={refusalOf(fetcher.data)} />
      <PersonFacts
        eventId={eventId}
        userId={holder.kind === 'person' ? String(holder.id) : null}
        excludeServiceAssignmentId={service.id}
        timeZone={timeZone}
        referenceYear={referenceYear}
      />
    </fetcher.Form>
  )
}

/** What the server refused in the form, which its own checks let through. */
function refusalOf(reply: unknown): string[] | undefined {
  const error = (reply as { error?: { assigneeId?: string[] } | null } | undefined)?.error
  return error?.assigneeId ?? undefined
}

/** The groups first, then « Écrire un texte… » after the people: what the service allows, and what it already has. */
function extrasOf(service: AssignableService, groups: DutyGroup[]): DropdownExtras | undefined {
  const { holder } = service
  const before: DropdownExtra[] = (service.allowsGroup ? groups : []).map(group => ({
    value: dutyHolderValue({ kind: 'group', id: group.id }),
    label: formatGroupName(group.name),
    facts: m.programs_assign_service_group_facts({
      name: formatPersonName(group.responsible),
      count: group.members,
    }),
    icon: <GroupIcon />,
  }))
  if (holder?.kind === 'group' && !before.some(each => each.value === pickedOf(service))) {
    before.unshift({ value: pickedOf(service), label: dutyHolderLabel(holder), icon: <GroupIcon /> })
  }
  const after: DropdownExtra[] = service.allowsText
    ? [
        {
          value: dutyHolderValue({ kind: 'text', text: '' }),
          label: m.programs_assign_service_write(),
          facts: m.programs_assign_service_write_hint(),
        },
      ]
    : []
  if (before.length === 0 && after.length === 0) return undefined
  return {
    before,
    after,
    beforeLabel: m.programs_assign_service_groups(),
    peopleLabel: m.programs_assign_service_people(),
    searchPlaceholder: before.length > 0 ? m.programs_assign_service_search() : m.person_dropdown_search_placeholder(),
  }
}

function GroupIcon() {
  return (
    <span
      aria-hidden="true"
      className="flex size-6 shrink-0 items-center justify-center rounded-md bg-hover text-muted-foreground"
    >
      <UsersRound className="size-3.5" />
    </span>
  )
}
