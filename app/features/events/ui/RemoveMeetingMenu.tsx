import { Loader2, MoreHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useFetcher } from 'react-router'
import { toast } from 'sonner'

import type { RemoveMeetingResult } from '~/features/events/model/attendance-adding'
import * as m from '~/i18n/paraglide/messages'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/shared/ui/alert-dialog'
import { Button } from '~/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/shared/ui/dropdown-menu'

interface RemoveMeetingMenuProps {
  meeting: { eventId: number; inPerson: number | null; online: number | null; hasSchedules: boolean }
  /** The meeting's long day, with its year (« jeudi 15 octobre 2026 »). */
  date: string
}

const shown = (count: number | null) => (count == null ? '—' : String(count))

/**
 * The "…" menu of a meeting's panel on the attendance page, for whoever corrects attendance: "Remove this meeting",
 * confirmed in a dialog that says what goes. A meeting holding a schedule is not removed here: the dialog says to
 * delete its program first, from its page, which keeps its attendance.
 */
export function RemoveMeetingMenu({ meeting, date }: RemoveMeetingMenuProps) {
  const fetcher = useFetcher<RemoveMeetingResult>()
  const [confirming, setConfirming] = useState(false)
  const busy = fetcher.state !== 'idle'
  const counted = meeting.inPerson != null || meeting.online != null

  // Removed, or gone meanwhile: the page reloads without it, its panel closes and the layout says which. Refused (it
  // holds a schedule since): said here, and it stays.
  const submitted = useRef(false)
  useEffect(() => {
    if (fetcher.state !== 'idle' || !submitted.current) return
    submitted.current = false
    setConfirming(false)
    if (fetcher.data != null && !fetcher.data.ok) toast.error(fetcher.data.message)
  }, [fetcher.state, fetcher.data])

  function remove() {
    submitted.current = true
    fetcher.submit(null, { method: 'post', action: `/attendance/meetings/${meeting.eventId}/remove` })
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={m.common_more_actions()}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirming(true)}>
            <Trash2 />
            {m.attendance_remove()}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={next => !busy && setConfirming(next)}>
        <AlertDialogContent>
          {meeting.hasSchedules ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{m.attendance_remove_schedule_title()}</AlertDialogTitle>
                <AlertDialogDescription>{m.attendance_remove_schedule_body()}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>
                <Button asChild>
                  <Link to={`/programs/events/${meeting.eventId}`}>{m.attendance_remove_open()}</Link>
                </Button>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{m.attendance_remove_title({ date })}</AlertDialogTitle>
                <AlertDialogDescription>
                  {m.attendance_remove_body()}{' '}
                  {counted
                    ? m.attendance_remove_counts({ inPerson: shown(meeting.inPerson), online: shown(meeting.online) })
                    : m.attendance_remove_no_counts()}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>{m.common_cancel()}</AlertDialogCancel>
                {/* A plain button: the dialog stays open until the server answers. */}
                <Button variant="destructive" disabled={busy} onClick={remove}>
                  {busy && <Loader2 className="animate-spin" />}
                  {m.attendance_remove_confirm()}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
