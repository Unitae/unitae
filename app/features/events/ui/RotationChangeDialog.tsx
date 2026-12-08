import { useState } from 'react'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { DateInput } from '~/shared/ui/DateInput'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/shared/ui/dialog'

/** How many coming events a changed list reaches, and how many keep the value they hold by hand. */
export interface ListChangeCounts {
  changes: number
  keeps: number
}

/**
 * « Changer la liste à partir du… »: a changed list applies from a day, next week by default. It says how many coming
 * events take the new values and how many keep their own; confirming gives the day back to the caller.
 */
export function RotationChangeDialog({
  open,
  name,
  defaultFrom,
  min,
  counts,
  onCancel,
  onConfirm,
  onFromChange,
}: {
  open: boolean
  /** The changed list's name, from the data. */
  name: string
  defaultFrom: string
  min: string
  counts: ListChangeCounts | null
  onCancel: () => void
  onConfirm: (from: string) => void
  /** Told of each day picked, so the counts follow it. */
  onFromChange?: (day: string) => void
}) {
  const [from, setFrom] = useState(defaultFrom)
  return (
    <Dialog open={open} onOpenChange={next => !next && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.repetitions_change_list_title()}</DialogTitle>
          <DialogDescription>{m.repetitions_change_list_body({ name })}</DialogDescription>
        </DialogHeader>
        <DateInput
          id="rotation-change-from"
          value={from || null}
          min={min}
          onChange={next => {
            const day = next ?? ''
            setFrom(day)
            if (day !== '') onFromChange?.(day)
          }}
        />
        {counts != null && (
          <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/40 p-3 text-sm">
            <p className="m-0 font-semibold">{m.repetitions_change_list_changes({ count: counts.changes })}</p>
            <p className="m-0 text-muted-foreground">{m.repetitions_change_list_keeps({ count: counts.keeps })}</p>
          </div>
        )}
        <p className="m-0 text-muted-foreground text-sm">{m.repetitions_change_list_cut()}</p>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel}>
            {m.common_cancel()}
          </Button>
          <Button type="button" disabled={from === ''} onClick={() => onConfirm(from)}>
            {m.repetitions_change_list_apply()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
