import { useId } from 'react'

import type { PersonKind } from '~/features/publishers/model/person-kind'
import * as m from '~/i18n/paraglide/messages'
import { RadioGroup, RadioGroupItem } from '~/shared/ui/radio-group'
import { cn } from '~/shared/utils/utils'

import { personKindDescription, personKindLabel } from './person-kind-labels'

interface PersonKindFieldProps {
  value: PersonKind
  onValueChange: (kind: PersonKind) => void
  /** The kinds this person may be given. */
  choices: readonly PersonKind[]
  /** Why a kind is missing from the choices. */
  note?: string | null
  error?: string
}

/** Student, unbaptized or baptized publisher, posted as `kind`: cards saying what each one may receive. */
export function PersonKindField({ value, onValueChange, choices, note, error }: PersonKindFieldProps) {
  const id = useId()
  return (
    <div className="col-span-full flex flex-col gap-2">
      <RadioGroup
        name="kind"
        value={value}
        onValueChange={kind => onValueChange(kind as PersonKind)}
        aria-label={m.publishers_form_kind_section()}
        className="gap-1.5"
      >
        {choices.map(kind => (
          <label
            key={kind}
            htmlFor={`${id}-${kind}`}
            className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-md border border-border px-3 py-2.5 transition-colors duration-(--u-duration-fast) hover:bg-hover',
              'has-[[data-state=checked]]:border-brand has-[[data-state=checked]]:bg-brand-soft',
            )}
          >
            <RadioGroupItem
              id={`${id}-${kind}`}
              value={kind}
              className="mt-0.5"
              aria-invalid={error != null && kind === value ? true : undefined}
            />
            <span className="flex flex-1 flex-col gap-0.5">
              <span className="font-medium text-sm">{personKindLabel(kind)}</span>
              <span className="text-muted-foreground text-sm">{personKindDescription(kind)}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
      {note && !error && <p className="text-faint text-xs">{note}</p>}
      {error && <p className="text-destructive text-xs">{error}</p>}
    </div>
  )
}
