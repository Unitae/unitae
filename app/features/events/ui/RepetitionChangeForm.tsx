import { useEffect, useRef, useState } from 'react'
import { Form, Link, useFetcher } from 'react-router'
import type { RepetitionComing } from '~/features/events/server/repetition-events.queries'
import type { RepetitionFormData } from '~/features/events/server/repetition-form.queries'
import { FieldError } from '~/features/events/ui/creation/creation-fields'
import { RepetitionChangeList } from '~/features/events/ui/RepetitionChangeList'
import { RepetitionValueFields } from '~/features/events/ui/RepetitionForm'
import { RepetitionRhythm } from '~/features/events/ui/RepetitionRhythm'
import { type ListChangeCounts, RotationChangeDialog } from '~/features/events/ui/RotationChangeDialog'
import { changeRows } from '~/features/events/ui/repetition-change-labels'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { DateInput } from '~/shared/ui/DateInput'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import { useFormChanges } from '~/shared/ui/hooks/use-form-changes'
import { Label } from '~/shared/ui/label'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { addDays, mondayOf } from '~/shared/utils/calendar-day'
import { countChangedFields } from '~/shared/utils/form-changes'

interface RepetitionChangeFormProps {
  form: RepetitionFormData
  rule: NonNullable<RepetitionFormData['rule']>
  coming: RepetitionComing
  today: string
  /** When the page was read: what has begun by then stays. */
  now: Date
  timeZone: string
  errors?: Record<string, string[]>
}

/** The changes made to the repetition: the date they take effect on, and who follows, say how, not what. */
function countChanges(before: FormData, after: FormData): number {
  const of = (data: FormData) => {
    const copy = new FormData()
    for (const [name, value] of data) if (name !== 'from' && name !== 'movePrepared') copy.append(name, value)
    return copy
  }
  return countChangedFields(of(before), of(after))
}

/**
 * « Modifier la règle de récurrence » (board TourB-Repetition): its rhythm and values, « À partir du » in the
 * save bar, and beside them what each coming event will do. Field names match `repetitionChangeSchema`, `field-<id>` and
 * `duty-<id>`.
 */
export function RepetitionChangeForm({
  form,
  rule,
  coming,
  today,
  now,
  timeZone,
  errors = {},
}: RepetitionChangeFormProps) {
  const { kind } = form
  const [terms, setTerms] = useState({ weekDay: rule.weekDay, startTime: rule.startTime, endTime: rule.endTime })
  const earliest = rule.validFrom > today ? rule.validFrom : today
  const [from, setFrom] = useState(
    coming.events.find(event => event.occurrenceDay >= earliest)?.occurrenceDay ?? earliest,
  )
  const [movePrepared, setMovePrepared] = useState(false)
  const { ref, changes } = useFormChanges(countChanges)
  const formNode = useRef<HTMLFormElement | null>(null)
  const setFormNode = (node: HTMLFormElement | null) => {
    formNode.current = node
    ref(node)
  }
  // A changed list asks from which day it applies first; confirming submits the form with that day.
  const [listNames, setListNames] = useState<string[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  // The counts of the changed list from a day: asked of the server, which reads the same plan the save applies.
  const counter = useFetcher<{ counts: ListChangeCounts | null }>()
  const askCounts = (day: string) => {
    if (formNode.current == null) return
    const data = new FormData(formNode.current)
    data.set('intent', 'counts')
    data.set('from', day)
    counter.submit(data, { method: 'post' })
  }
  useEffect(() => {
    if (!confirmed) return
    setConfirmed(false)
    formNode.current?.requestSubmit()
  }, [confirmed])
  const nextWeek = addDays(mondayOf(today), 7)
  let defaultFrom = earliest
  if (nextWeek > earliest) defaultFrom = nextWeek
  const { rows, prepared } = changeRows({
    coming,
    kind,
    before: rule,
    draft: { ...terms, from, movePrepared, changes },
    timeZone,
    now,
  })
  return (
    <Form
      ref={setFormNode}
      method="post"
      className="flex flex-col gap-6 pb-28 xl:flex-row xl:items-start xl:gap-8"
      onSubmit={event => {
        if (listNames.length === 0 || confirmed) return
        event.preventDefault()
        setDialogOpen(true)
        askCounts(defaultFrom)
      }}
    >
      <div className="flex max-w-3xl min-w-0 flex-1 flex-col gap-6">
        <RepetitionRhythm terms={terms} onChange={setTerms} wholeDays={kind.wholeDays} errors={errors} />
        <RepetitionValueFields form={form} errors={errors} today={today} onListsChange={setListNames} />
      </div>
      <RepetitionChangeList
        rows={rows}
        prepared={prepared}
        movePrepared={movePrepared}
        onMovePreparedChange={setMovePrepared}
      />
      <FormSaveBar changes={changes}>
        <div className="flex items-center gap-2 max-md:w-full">
          <Label htmlFor="repetition-change-from" className="font-normal whitespace-nowrap">
            {m.repetitions_change_from()}
          </Label>
          <div className="flex min-w-0 flex-col max-md:flex-1 md:w-56">
            <DateInput
              id="repetition-change-from"
              name="from"
              value={from || null}
              min={earliest}
              max={rule.validUntil ?? undefined}
              onChange={next => setFrom(next ?? '')}
              aria-invalid={errors.from != null}
            />
            <FieldError messages={errors.from} />
          </div>
        </div>
        <Button asChild variant="ghost">
          <Link to={`/programs/repetitions?repetition=${rule.id}`}>{m.common_cancel()}</Link>
        </Button>
        <SubmitButton disabled={changes === 0}>{m.repetitions_form_submit()}</SubmitButton>
      </FormSaveBar>
      <RotationChangeDialog
        open={dialogOpen}
        name={listNames.join(', ')}
        defaultFrom={defaultFrom}
        min={earliest}
        counts={counter.data?.counts ?? null}
        onFromChange={askCounts}
        onCancel={() => setDialogOpen(false)}
        onConfirm={day => {
          setFrom(day)
          setDialogOpen(false)
          setConfirmed(true)
        }}
      />
    </Form>
  )
}
