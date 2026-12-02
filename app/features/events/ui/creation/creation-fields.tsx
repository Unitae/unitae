import { DateInput } from '~/shared/ui/DateInput'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'

/** A day of the form, named for `programmeCreationSchema`. */
export function DayField({
  id,
  name,
  label,
  value,
  onChange,
  min,
  errors,
}: {
  id: string
  name: string
  label: string
  value: string
  onChange: (value: string) => void
  min: string
  errors: string[] | null | undefined
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <DateInput
        id={id}
        name={name}
        value={value || null}
        min={min}
        onChange={next => onChange(next ?? '')}
        aria-invalid={errors != null && errors.length > 0}
        aria-describedby={errors?.length ? `${id}-error` : undefined}
      />
      <FieldError id={`${id}-error`} messages={errors} />
    </div>
  )
}

/** A time of the form, named for `programmeCreationSchema`. */
export function TimeField({
  id,
  name,
  label,
  value,
  onChange,
  errors,
}: {
  id: string
  name: string
  label: string
  value: string
  onChange: (value: string) => void
  errors: string[] | null | undefined
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={name}
        type="time"
        value={value}
        onChange={event => onChange(event.target.value)}
        aria-invalid={errors != null && errors.length > 0}
        aria-describedby={errors?.length ? `${id}-error` : undefined}
      />
      <FieldError id={`${id}-error`} messages={errors} />
    </div>
  )
}

/** The first error of a field, or of the form. */
export function FieldError({ id, messages }: { id?: string; messages: string[] | null | undefined }) {
  if (!messages?.length) return null
  return (
    <p id={id} className="text-destructive text-sm">
      {messages[0]}
    </p>
  )
}
