import { Undo2 } from 'lucide-react'

import type { bulkSelection, SelectedSchedule } from '~/features/events/model/bulk-selection'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/shared/ui/alert-dialog'
import { formatEventDate } from '~/shared/utils/event-time'

import { Group, type Line } from './BulkPublishDialog'
import { scheduleTitle } from './ScheduleHeading'

/**
 * Bulk « Retirer… » asks first, as « Publier… » does (D42): the published schedules of the reader's that go back to
 * drafts, each with its event and day, the events holding none withdrawn as a whole, and the published schedules seen
 * that stay so because they are someone else's. Nobody is told.
 */
export function BulkWithdrawDialog({
  withdraw,
  timeZone,
  busy,
  onCancel,
  onConfirm,
}: {
  withdraw: ReturnType<typeof bulkSelection>['withdraw']
  timeZone: string
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const scheduleLine = ({ row, chip }: SelectedSchedule): Line => ({
    key: `s${chip.id}`,
    title: scheduleTitle(chip),
    day: row.startDate,
    note: row.name,
  })
  const yours: Line[] = [
    ...withdraw.yours.map(scheduleLine),
    ...withdraw.whole.map(row => ({ key: `e${row.id}`, title: row.name, day: row.startDate })),
  ]
  const others = withdraw.others.map(scheduleLine)
  const day = (date: Date | string) => formatEventDate(date, timeZone, getLocale(), { day: 'numeric', month: 'short' })

  return (
    <AlertDialog open onOpenChange={open => !open && onCancel()}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{m.programs_bulk_withdraw_title({ count: yours.length })}</AlertDialogTitle>
          <AlertDialogDescription>{m.programs_bulk_withdraw_body()}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-3">
          <Group lines={yours} label={m.programs_bulk_withdraw_group({ count: yours.length })} day={day} />
          <Group
            lines={others}
            label={m.programs_bulk_withdraw_not_yours({ count: others.length })}
            hint={m.programs_bulk_withdraw_not_yours_hint()}
            day={day}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{m.common_cancel()}</AlertDialogCancel>
          <AlertDialogAction disabled={busy} onClick={onConfirm}>
            <Undo2 />
            {m.programs_bulk_withdraw_submit({ count: yours.length })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
