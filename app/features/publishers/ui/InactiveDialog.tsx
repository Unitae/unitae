import { useState } from 'react'
import { Form } from 'react-router'

import { type CalendarMonth, monthOfInactivity } from '~/features/publishers/model/inactive-month'
import type { PublisherRecord } from '~/features/publishers/server/publisher-record.queries'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/shared/ui/dialog'
import { formatPersonName } from '~/shared/utils/format-person-name'

import { MonthYearField } from './MonthYearField'

// How far back the years go when the birth date is unknown: inactivity recorded on arriving in Unitae can be old.
const YEARS_BACK_WITHOUT_BIRTH = 40

interface InactiveDialogProps {
  open: boolean
  onClose: () => void
  record: PublisherRecord
  action: string
  /** Today in the congregation's zone (`YYYY-MM-DD`): its month is the latest inactivity can start. */
  today: string
}

/** The years offered, from the person's baptism, or their birth, or far enough back, to this one. */
function yearsFor(record: PublisherRecord, current: CalendarMonth): number[] {
  const bound = record.baptismDate ?? record.birthDate
  const first = bound ? bound.getUTCFullYear() : current.year - YEARS_BACK_WITHOUT_BIRTH
  return Array.from({ length: current.year - first + 1 }, (_, index) => first + index)
}

/**
 * Marks someone inactive from a month, this one by default, or corrects that month when they already are. The
 * server refuses a month still to come, one not after their baptism or before their birth, and one at or before a
 * report where they preached.
 */
export function InactiveDialog({ open, onClose, record, action, today }: InactiveDialogProps) {
  const current = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 }
  const correction = record.inactiveAt != null
  const [since, setSince] = useState<CalendarMonth>(record.inactiveAt ? monthOfInactivity(record.inactiveAt) : current)
  return (
    <Dialog open={open} onOpenChange={next => !next && onClose()}>
      <DialogContent>
        <Form method="post" action={action} className="flex flex-col gap-4" onSubmit={onClose}>
          <DialogHeader>
            <DialogTitle>
              {correction
                ? m.publishers_record_change_inactive_month()
                : m.publishers_view_mark_as_inactive_dialog_title()}
            </DialogTitle>
            <DialogDescription className={correction ? 'sr-only' : undefined}>
              {correction ? formatPersonName(record) : m.publishers_view_mark_as_inactive_dialog_description()}
            </DialogDescription>
          </DialogHeader>
          {correction && <input type="hidden" name="correction" value="1" />}
          <div className="flex max-w-72 flex-col gap-2">
            <MonthYearField
              id="inactive-since"
              label={m.publishers_inactive_month_label()}
              names={{ month: 'month', year: 'year' }}
              value={since}
              onChange={value => value && setSince(value)}
              years={yearsFor(record, current)}
            />
            <p className="text-muted-foreground text-xs">{m.publishers_inactive_month_hint()}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {m.common_cancel()}
            </Button>
            <Button type="submit">{correction ? m.common_save() : m.publishers_view_mark_as_inactive_confirm()}</Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
