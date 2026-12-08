import { useRef, useState } from 'react'
import { ASSIGNEE_TEXT_MAX } from '~/features/events/model/assignee-text'
import {
  type DutyGroup,
  type DutyHolderKinds,
  dutyHolderValue,
  readDutyHolderValue,
} from '~/features/events/model/duty-holder'
import { dutyHolderExtras } from '~/features/events/ui/duty-holder-extras'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { PersonDropdown, type PersonOption } from '~/shared/ui/PersonDropdown'

interface DutyHolderFieldProps {
  id: string
  /** The field's name: it posts the holder as `dutyHolderValue` writes it (a person's id, `group:<id>`, `text:<text>`). */
  name: string
  people: PersonOption[]
  groups: DutyGroup[]
  /** What the duty allows beside a person. */
  kinds: DutyHolderKinds
  /** The holder it starts with, as `dutyHolderValue` writes it; '' for nobody. */
  defaultValue: string
}

/**
 * Who holds a duty in a form that is not an event's own (a repetition's): a person, and where the duty allows it a
 * publisher group or a free text, written in place of the list. Its choices are those of the event's duty picker.
 */
export function DutyHolderField({ id, name, people, groups, kinds, defaultValue }: DutyHolderFieldProps) {
  const [value, setValue] = useState(defaultValue)
  // « Choisir dans la liste » goes back to who was chosen there, not to nobody.
  const listed = useRef(readDutyHolderValue(defaultValue)?.kind === 'text' ? '' : defaultValue)
  const text = useRef<HTMLInputElement>(null)
  const holder = readDutyHolderValue(value) ?? { kind: 'none' as const }

  function choose(next: string) {
    setValue(next)
    if (readDutyHolderValue(next)?.kind !== 'text') {
      listed.current = next
      return
    }
    // « Écrire un texte… »: its field takes the list's place, ready to type.
    requestAnimationFrame(() => text.current?.focus())
  }

  if (holder.kind === 'text') {
    return (
      <div className="flex flex-col gap-1.5">
        <input type="hidden" name={name} value={value} />
        <Label htmlFor={`${id}-text`}>{m.programs_assign_service_text_label()}</Label>
        <Input
          ref={text}
          id={`${id}-text`}
          value={holder.text}
          onChange={event => setValue(dutyHolderValue({ kind: 'text', text: event.target.value }))}
          maxLength={ASSIGNEE_TEXT_MAX}
        />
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
    )
  }
  return (
    <PersonDropdown
      id={id}
      name={name}
      people={people}
      value={value}
      onValueChange={choose}
      placeholder={m.programs_assign_service_select_publisher()}
      noneLabel={m.programs_assign_service_none()}
      extras={dutyHolderExtras({ ...kinds, picked: value }, groups)}
    />
  )
}
