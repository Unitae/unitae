import { ASSIGNEE_TEXT_MAX } from '~/features/events/model/assignee-text'
import {
  type DutyGroup,
  type DutyHolderKinds,
  dutyHolderValue,
  readDutyHolderValue,
} from '~/features/events/model/duty-holder'
import type { KindField } from '~/features/events/model/kind-field.type'
import type { RuleAnswer, RuleHolder } from '~/features/events/model/rule-values'
import { ruleHolderOf } from '~/features/events/model/rule-values'
import { dutyHolderExtras } from '~/features/events/ui/duty-holder-extras'
import * as m from '~/i18n/paraglide/messages'
import { DateInput } from '~/shared/ui/DateInput'
import { Input } from '~/shared/ui/input'
import { PersonDropdown, type PersonOption } from '~/shared/ui/PersonDropdown'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'

/** One turn of a duty's list: its holder, as the duty picker writes it, a text being typed in its own field. */
export function DutyTurnPicker({
  id,
  duty,
  people,
  groups,
  turn,
  onChange,
}: {
  id: string
  duty: DutyHolderKinds & { id: number }
  people: PersonOption[]
  groups: DutyGroup[]
  turn: RuleHolder | null
  onChange: (turn: RuleHolder | null) => void
}) {
  const value = turn == null ? '' : dutyHolderValue(turn)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <PersonDropdown
        id={id}
        name=""
        people={people}
        value={value}
        onValueChange={next => {
          // « Écrire un texte… » keeps the text's field, empty until typed (a blank one is an empty turn when saved).
          if (readDutyHolderValue(next)?.kind === 'text') onChange({ kind: 'text', text: '' })
          else onChange(ruleHolderOf(readDutyHolderValue(next) ?? { kind: 'none' }))
        }}
        placeholder={m.programs_assign_service_select_publisher()}
        noneLabel={m.programs_assign_service_none()}
        extras={dutyHolderExtras({ ...duty, picked: value }, groups)}
      />
      {turn?.kind === 'text' && (
        <Input
          aria-label={m.programs_assign_service_text_label()}
          value={turn.text}
          maxLength={ASSIGNEE_TEXT_MAX}
          onChange={event => onChange({ kind: 'text', text: event.target.value })}
        />
      )}
    </div>
  )
}

/** The label a duty's turn reads in the preview: a person's name, a group's, a text; null for an empty turn. */
export function dutyTurnLabel(turn: RuleHolder | null, people: PersonOption[], groups: DutyGroup[]): string | null {
  if (turn == null) return null
  if (turn.kind === 'text') return turn.text.trim() === '' ? null : turn.text
  if (turn.kind === 'group') {
    const group = groups.find(each => each.id === turn.id)
    return group == null ? null : formatGroupName(group.name)
  }
  const person = people.find(each => each.id === turn.id)
  return person == null ? null : (person.name ?? formatPersonName(person))
}

// Radix refuses an empty item value: the blank choice is this placeholder, sent as '' all the same.
const NO_CHOICE = '__none__'

/** One turn of a question's list: a person, a choice, a date or a text, as the question takes its own answer. */
export function AnswerTurnPicker({
  id,
  field,
  people,
  turn,
  onChange,
}: {
  id: string
  field: KindField
  people: PersonOption[]
  turn: RuleAnswer | null
  onChange: (turn: RuleAnswer | null) => void
}) {
  const value = turn?.value ?? ''
  if (field.type === 'person') {
    return (
      <PersonDropdown
        id={id}
        name=""
        people={people}
        value={turn?.memberId == null ? '' : String(turn.memberId)}
        onValueChange={next => onChange(next === '' ? null : { value: '', memberId: Number(next) })}
        placeholder={m.programs_assign_service_select_publisher()}
        noneLabel={m.programs_assign_service_none()}
      />
    )
  }
  if (field.type === 'date') {
    return (
      <DateInput
        id={id}
        value={value === '' ? null : value}
        onChange={next => onChange(next == null ? null : { value: next, memberId: null })}
      />
    )
  }
  if (field.type === 'choice') {
    return (
      <Select
        value={value === '' ? NO_CHOICE : value}
        onValueChange={next => onChange({ value: next === NO_CHOICE ? '' : next, memberId: null })}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_CHOICE} />
          {field.options.map(option => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }
  return (
    <Input
      id={id}
      type={field.type === 'link' ? 'url' : 'text'}
      value={value}
      onChange={event => onChange({ value: event.target.value, memberId: null })}
    />
  )
}

/** The label an answer turn reads in the preview: a person's name, or its text; null for an empty turn. */
export function answerTurnLabel(turn: RuleAnswer | null, people: PersonOption[]): string | null {
  if (turn == null) return null
  if (turn.memberId != null) {
    const person = people.find(each => each.id === turn.memberId)
    return person == null ? null : (person.name ?? formatPersonName(person))
  }
  return turn.value.trim() === '' ? null : turn.value
}
