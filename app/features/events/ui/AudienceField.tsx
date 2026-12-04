import { useId, useState } from 'react'
import { type Audience, FOR_EVERYONE, namesNobody } from '~/features/events/model/audience'
import { AUDIENCE_FIELD, type AudienceChoices, audienceFieldValue } from '~/features/events/model/audience-form'
import { FieldError } from '~/features/events/ui/creation/creation-fields'
import * as m from '~/i18n/paraglide/messages'
import { getRoleDisplayName } from '~/shared/types/role'
import { ChoiceChips, type ChoiceChipsLabels, type ChoiceOption } from '~/shared/ui/ChoiceChips'
import { RadioGroup, RadioGroupItem } from '~/shared/ui/radio-group'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'
import { cn } from '~/shared/utils/utils'

interface AudienceFieldProps {
  choices: AudienceChoices
  /** What it holds now, or the kind's default on something new. */
  defaultValue: Audience
  /** Its kind is counted for the averages: « Certains seulement » is not offered, with the reason (D80). */
  counted?: boolean
  /**
   * Something new, created as it is shown: the value is always sent. An edit form sends it only once changed, so that a
   * page opened before someone else changed it never puts the old value back, opening what was made private meanwhile.
   */
  sendAlways?: boolean
  errors?: string[]
}

type Lists = Pick<Audience, 'groups' | 'roles' | 'members'>

const isPrivate = (audience: Audience) => audience.restricted || !namesNobody(audience)

/**
 * « Pour qui » (spec D81): the whole congregation, or some only, then the groups, roles and people chosen, which add up.
 * Sent as one field (`audience`), so that it is one change. Nothing marks it anywhere else.
 */
export function AudienceField({
  choices,
  defaultValue,
  counted = false,
  sendAlways = false,
  errors,
}: AudienceFieldProps) {
  const id = useId()
  const [restricted, setRestricted] = useState(isPrivate(defaultValue))
  const [lists, setLists] = useState<Lists>({
    groups: [...defaultValue.groups],
    roles: [...defaultValue.roles],
    members: [...defaultValue.members],
  })
  const value = restricted ? audienceFieldValue({ restricted: true, ...lists }) : audienceFieldValue(FOR_EVERYONE)
  const shown = audienceFieldValue(isPrivate(defaultValue) ? { ...defaultValue, restricted: true } : FOR_EVERYONE)
  // Saved private to nobody, as it is still: said, never cleared by the page (D80).
  const nobodyLeft =
    restricted && namesNobody({ restricted, ...lists }) && isPrivate(defaultValue) && namesNobody(defaultValue)
  // An id no longer offered (none in normal use) stays in the field as it is, never dropped by a save.
  const set = (list: keyof Lists) => (next: number[]) => setLists(current => ({ ...current, [list]: next }))
  return (
    <div className="flex flex-col gap-3">
      {(sendAlways || value !== shown) && <input type="hidden" name={AUDIENCE_FIELD} value={value} />}
      <RadioGroup
        value={restricted ? 'some' : 'everyone'}
        onValueChange={next => setRestricted(next === 'some')}
        aria-label={m.audience_title()}
        className="gap-1.5"
      >
        <Choice
          id={`${id}-everyone`}
          value="everyone"
          label={m.audience_everyone()}
          hint={m.audience_everyone_hint()}
        />
        <Choice
          id={`${id}-some`}
          value="some"
          label={m.audience_some()}
          hint={counted ? m.audience_refused_counted() : m.audience_some_hint()}
          disabled={counted && !restricted}
        />
      </RadioGroup>
      {restricted && (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset would need a legend; the radio above names the lists
        <div
          role="group"
          aria-label={m.audience_some()}
          aria-describedby={nobodyLeft ? `${id}-nobody` : undefined}
          className="flex flex-col gap-4 pl-7"
        >
          <AudienceList
            id={`${id}-groups`}
            label={m.audience_groups()}
            hint={m.audience_groups_hint()}
            options={choices.groups.map(group => ({ id: group.id, label: formatGroupName(group.name) }))}
            chosen={lists.groups}
            onChange={set('groups')}
            labels={{
              add: m.audience_add_group(),
              remove: name => m.audience_remove({ name }),
              search: m.audience_search_group(),
              noMatch: m.audience_no_group(),
            }}
          />
          <AudienceList
            id={`${id}-roles`}
            label={m.audience_roles()}
            hint={m.audience_roles_hint()}
            options={choices.roles.map(role => ({
              id: role.id,
              label: getRoleDisplayName(role),
              builtIn: role.isBuiltIn,
            }))}
            chosen={lists.roles}
            onChange={set('roles')}
            labels={{
              add: m.role_chips_add(),
              remove: name => m.audience_remove({ name }),
              search: m.role_chips_search(),
              noMatch: m.role_chips_no_match(),
            }}
          />
          <AudienceList
            id={`${id}-people`}
            label={m.audience_people()}
            options={choices.people.map(person => ({ id: person.id, label: formatPersonName(person) }))}
            chosen={lists.members}
            onChange={set('members')}
            labels={{
              add: m.audience_add_person(),
              remove: name => m.audience_remove({ name }),
              search: m.audience_search_person(),
              noMatch: m.audience_no_person(),
            }}
          />
          {nobodyLeft && (
            <p id={`${id}-nobody`} className="m-0 text-muted-foreground text-sm">
              {m.audience_nobody_left()}
            </p>
          )}
        </div>
      )}
      <FieldError messages={errors} />
    </div>
  )
}

function Choice({
  id,
  value,
  label,
  hint,
  disabled = false,
}: {
  id: string
  value: string
  label: string
  hint: string
  disabled?: boolean
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex items-start gap-2.5 rounded-md border border-border px-3 py-2.5 transition-colors duration-(--u-duration-fast)',
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-hover',
        'has-[[data-state=checked]]:border-brand has-[[data-state=checked]]:bg-brand-soft',
      )}
    >
      <RadioGroupItem id={id} value={value} disabled={disabled} className="mt-0.5" />
      <span className="flex flex-1 flex-col gap-0.5">
        <span className="font-medium text-sm">{label}</span>
        <span className="text-muted-foreground text-sm">{hint}</span>
      </span>
    </label>
  )
}

/** One of the three lists: its chips, and someone it names who is no longer offered kept as they are. */
function AudienceList({
  id,
  label,
  hint,
  options,
  chosen,
  onChange,
  labels,
}: {
  id: string
  label: string
  hint?: string
  options: ChoiceOption[]
  chosen: readonly number[]
  onChange: (next: number[]) => void
  labels: ChoiceChipsLabels
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="font-medium text-sm">
        {label}
      </span>
      {hint != null && <span className="-mt-1 text-faint text-xs">{hint}</span>}
      <ChoiceChips options={options} selectedIds={chosen} onChange={onChange} labelledBy={id} labels={labels} />
    </div>
  )
}
