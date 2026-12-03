import { Callout } from '@unitae/ui'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { useFetcher } from 'react-router'
import { endOf } from '~/features/events/model/repetition-end'
import type { RepetitionEnd } from '~/features/events/server/repetition-end.queries'
import { endPreview, firstLastDay } from '~/features/events/ui/repetition-end-labels'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Checkbox } from '~/shared/ui/checkbox'
import { DateInput } from '~/shared/ui/DateInput'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/shared/ui/dialog'
import { useCloseOnSave } from '~/shared/ui/hooks/use-close-on-save'
import { Label } from '~/shared/ui/label'

interface RepetitionEndDialogProps {
  ruleId: number
  /** « Chaque mercredi, 9:30 – 11:00 » */
  title: string
  today: string
  /** It has an end already: « Changer la fin… ». */
  ending: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  /** What opened it, focused again when it closes. */
  trigger: RefObject<HTMLButtonElement | null>
}

interface Loaded {
  end: RepetitionEnd
  now: Date
  timeZone: string
}

type Saved = { ok: true } | { ok: false; error: string }

/**
 * « Arrêter… », or « Changer la fin… » once it has an end (spec D32, D67, D78): its last day, and what that day takes
 * away, keeps and tells, as it stands when the dialog opens.
 */
export function RepetitionEndDialog({
  ruleId,
  title,
  today,
  ending,
  open,
  onOpenChange,
  trigger,
}: RepetitionEndDialogProps) {
  const reader = useFetcher<Loaded>({ key: `repetition-end-${ruleId}` })
  const address = `/programs/repetitions/${ruleId}/end`
  // Held here, not by the form: the save reads the repetition again, and the form goes while it does.
  const saver = useFetcher<Saved>({ key: `repetition-end-save-${ruleId}` })
  useCloseOnSave(saver, () => onOpenChange(false))
  const { load } = reader
  useEffect(() => {
    if (open) load(address)
  }, [open, load, address])
  const loaded = reader.state === 'idle' ? reader.data : undefined
  // What an earlier opening was refused is not said again.
  const [answered, setAnswered] = useState<Saved | undefined>(undefined)
  const saved = saver.data
  const wasOpen = useRef(open)
  useEffect(() => {
    if (open && !wasOpen.current) setAnswered(saved)
    wasOpen.current = open
  }, [open, saved])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={event => {
          // Back to the button that opened it, or, the repetition gone with its panel, to the list.
          const target = trigger.current?.isConnected
            ? trigger.current
            : document.querySelector<HTMLElement>('[data-row-primary]')
          if (target == null) return
          event.preventDefault()
          target.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {ending ? m.repetitions_end_title_change({ title }) : m.repetitions_end_title({ title })}
          </DialogTitle>
          <DialogDescription>{m.repetitions_end_description()}</DialogDescription>
        </DialogHeader>
        {loaded == null ? (
          <p className="text-muted-foreground m-0 text-sm" role="status">
            {m.repetitions_end_loading()}
          </p>
        ) : (
          <EndForm
            // As it stands now: nothing kept from another opening.
            key={String(loaded.now)}
            loaded={loaded}
            saver={saver}
            refusal={saver.state === 'idle' && saved !== answered && saved?.ok === false ? saved.error : null}
            action={address}
            today={today}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function EndForm({
  loaded,
  saver,
  refusal,
  action,
  today,
  onClose,
}: {
  loaded: Loaded
  saver: ReturnType<typeof useFetcher<Saved>>
  refusal: string | null
  action: string
  today: string
  onClose: () => void
}) {
  const { end, now, timeZone } = loaded
  const ends = endOf(end.chain) != null
  const [lastDay, setLastDay] = useState(firstLastDay(end))
  const [endless, setEndless] = useState(false)
  const preview = endPreview(end, endless ? null : lastDay, { today, now: new Date(now), timeZone })
  const stops = preview.does === 'stop' || preview.does === 'remove'
  return (
    <saver.Form method="post" action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="repetition-last-day">{m.repetitions_end_last_day()}</Label>
        <DateInput
          id="repetition-last-day"
          name="lastDay"
          value={endless ? null : lastDay || null}
          onChange={next => setLastDay(next ?? '')}
          min={today}
          disabled={endless}
        />
        {ends && (
          <label htmlFor="repetition-endless" className="flex items-center gap-2 text-sm">
            <Checkbox
              id="repetition-endless"
              name="endless"
              checked={endless}
              onCheckedChange={next => setEndless(next === true)}
            />
            {m.repetitions_end_endless()}
          </label>
        )}
      </div>
      <ul className="m-0 list-disc space-y-1 pl-4 text-sm empty:hidden" aria-live="polite">
        {preview.lines.map(line => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {refusal != null && <Callout tone="danger" role="alert" title={refusal} />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {m.common_cancel()}
        </Button>
        <Button
          type="submit"
          variant={stops ? 'destructive' : 'default'}
          disabled={preview.does === 'same' || saver.state !== 'idle'}
        >
          {preview.does === 'remove'
            ? m.common_delete()
            : stops || !ends
              ? m.repetitions_end_stop()
              : m.repetitions_end_save()}
        </Button>
      </DialogFooter>
    </saver.Form>
  )
}
