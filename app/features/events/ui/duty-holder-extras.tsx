import { UsersRound } from 'lucide-react'
import {
  type DutyGroup,
  type DutyHolder,
  type DutyHolderKinds,
  dutyHolderLabel,
  dutyHolderValue,
} from '~/features/events/model/duty-holder'
import * as m from '~/i18n/paraglide/messages'
import type { DropdownExtra, DropdownExtras } from '~/shared/ui/person-dropdown-items'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'

// What a duty's holder picker offers beside the people: its publisher groups, and writing a free text. Shared by the
// event's duty picker and the repetition form's, so a duty offers the same choices in both.

/**
 * The groups first, then « Écrire un texte… » after the people: what a duty allows, and what it already holds (`picked`,
 * the picker's value of it, kept as an option when it is a group no longer offered). Undefined when there is nothing beside the people.
 */
export function dutyHolderExtras(
  duty: DutyHolderKinds & { holder?: DutyHolder; picked: string },
  groups: DutyGroup[],
): DropdownExtras | undefined {
  const { holder } = duty
  const before: DropdownExtra[] = (duty.allowsGroup ? groups : []).map(group => ({
    value: dutyHolderValue({ kind: 'group', id: group.id }),
    label: formatGroupName(group.name),
    facts: m.programs_assign_service_group_facts({
      name: formatPersonName(group.responsible),
      count: group.members,
    }),
    icon: <GroupIcon />,
  }))
  if (holder?.kind === 'group' && !before.some(each => each.value === duty.picked)) {
    before.unshift({ value: duty.picked, label: dutyHolderLabel(holder), icon: <GroupIcon /> })
  }
  const after: DropdownExtra[] = duty.allowsText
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

export function GroupIcon() {
  return (
    <span
      aria-hidden="true"
      className="flex size-6 shrink-0 items-center justify-center rounded-md bg-hover text-muted-foreground"
    >
      <UsersRound className="size-3.5" />
    </span>
  )
}
