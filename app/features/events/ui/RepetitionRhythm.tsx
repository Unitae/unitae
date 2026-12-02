import { FormSection } from '@unitae/ui'
import type { ReactNode } from 'react'
import { dayLabel } from '~/features/events/model/day-label'
import type { RepetitionTerms } from '~/features/events/model/repetition-change'
import { FieldError, TimeField } from '~/features/events/ui/creation/creation-fields'
import * as m from '~/i18n/paraglide/messages'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'

/** Monday first, as the weeks of the programmes list. */
const WEEK = [1, 2, 3, 4, 5, 6, 0]

interface RepetitionRhythmProps {
  terms: RepetitionTerms
  onChange: (terms: RepetitionTerms) => void
  /** Whole days have no hours. */
  wholeDays: boolean
  errors: Record<string, string[]>
  /** A new repetition's first and last day. */
  children?: ReactNode
}

/** « Rythme »: a repetition's weekday, and its hours on a kind of hours. */
export function RepetitionRhythm({ terms, onChange, wholeDays, errors, children }: RepetitionRhythmProps) {
  return (
    <FormSection title={m.repetitions_form_rhythm()} description={m.repetitions_form_rhythm_body()}>
      <div className="col-span-full grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="repetition-weekday">{m.repetitions_form_weekday()}</Label>
          <Select
            name="weekDay"
            value={String(terms.weekDay)}
            onValueChange={weekDay => onChange({ ...terms, weekDay: Number(weekDay) })}
          >
            <SelectTrigger id="repetition-weekday" className="w-full sm:w-60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WEEK.map(day => (
                <SelectItem key={day} value={String(day)}>
                  {dayLabel(day)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError messages={errors.weekDay} />
        </div>
        {!wholeDays && (
          <>
            <TimeField
              id="repetition-start"
              name="startTime"
              label={m.repetitions_form_start()}
              value={terms.startTime}
              onChange={startTime => onChange({ ...terms, startTime })}
              errors={errors.startTime}
            />
            <TimeField
              id="repetition-end"
              name="endTime"
              label={m.repetitions_form_end()}
              value={terms.endTime}
              onChange={endTime => onChange({ ...terms, endTime })}
              errors={errors.endTime}
            />
          </>
        )}
        {children}
      </div>
    </FormSection>
  )
}
