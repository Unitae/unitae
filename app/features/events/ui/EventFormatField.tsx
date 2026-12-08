import type { ReactNode } from 'react'
import { EVENT_FORMATS, type EventFormatValue } from '~/features/events/model/event-format.type'
import { FieldError } from '~/features/events/ui/creation/creation-fields'
import * as m from '~/i18n/paraglide/messages'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'

// Radix refuses an empty item value: « Non précisé » is sent as this, which the form reads as no format (readEventFormat).
const NOT_SET = '__none__'

const LABELS: Record<EventFormatValue, () => string> = {
  OnSite: m.event_format_on_site,
  Hybrid: m.event_format_hybrid,
  Remote: m.event_format_remote,
}

/** The label of a format, « Non précisé » for none. */
export function eventFormatLabel(value: EventFormatValue | null): string {
  return value == null ? m.event_format_not_set() : LABELS[value]()
}

/**
 * « Format » of a meeting: on site, hybrid, by video, or not set. Sends the field `format` on every save; `mark` sits
 * beside its label (the repetition's own mark).
 */
export function EventFormatField({
  id,
  value,
  error,
  mark,
}: {
  id: string
  value: EventFormatValue | null
  error?: string[]
  mark?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <Label htmlFor={id}>{m.event_format_label()}</Label>
        {mark}
      </span>
      <Select name="format" defaultValue={value ?? NOT_SET}>
        <SelectTrigger id={id} className="w-full" aria-invalid={error != null && error.length > 0}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NOT_SET}>{m.event_format_not_set()}</SelectItem>
          {EVENT_FORMATS.map(format => (
            <SelectItem key={format} value={format}>
              {LABELS[format]()}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldError messages={error} />
    </div>
  )
}
