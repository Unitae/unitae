import { Panel } from '@unitae/ui'
import { MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useFetcher } from 'react-router'
import { type MeetingPartPlace, type PartRoom, roomLabel } from '~/features/events/model/part-places'
import * as m from '~/i18n/paraglide/messages'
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
import { Button } from '~/shared/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '~/shared/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/shared/ui/dropdown-menu'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'

interface MeetingRoomsBlockProps {
  rooms: PartRoom[]
  /** The programme's parts, each with its rooms and who holds them. */
  parts: { id: number; name: string; place?: MeetingPartPlace | null }[]
  /** Whether the programme is published: who a removal frees is then told. */
  published: boolean
  /** The meeting's day as the confirmation writes it (« mardi 2 décembre »). */
  day: string
  /** Where the room actions post: this programme's `rooms` route. */
  action: string
}

/**
 * « Salles de cette réunion » (design « TourA-Salles-Planning », decided 2026-11-28): the meeting's rooms, each with its
 * parts and the people assigned there. A room other than the main one can be renamed for this meeting, or taken out of
 * it, out of all its parts at once. Shown once the meeting has a room besides the main one.
 */
export function MeetingRoomsBlock({ rooms, parts, published, day, action }: MeetingRoomsBlockProps) {
  const [renaming, setRenaming] = useState<PartRoom | null>(null)
  const [removing, setRemoving] = useState<PartRoom | null>(null)
  if (rooms.length < 2) return null
  const partsIn = (room: PartRoom) => parts.filter(part => part.place?.roomIds.includes(room.id))
  const holdersIn = (room: PartRoom) => partsIn(room).flatMap(part => part.place?.holders[room.id] ?? [])
  return (
    <Panel title={m.programs_rooms_title()}>
      <ul className="m-0 list-none p-0">
        {rooms.map(room => (
          <li
            key={room.id}
            className="flex min-h-11 items-center gap-2 border-border border-b py-1 pr-2 pl-4.5 text-sm last:border-b-0"
          >
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
              <span>{roomLabel(room)}</span>
              <span className="text-faint text-xs">
                {room.isMain
                  ? m.programs_rooms_main_hint()
                  : [
                      m.programs_rooms_parts({ count: partsIn(room).length }),
                      holdersIn(room).length > 0 ? m.programs_rooms_people({ count: holdersIn(room).length }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
              </span>
            </span>
            {!room.isMain && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 sm:size-8"
                    aria-label={m.programs_rooms_actions({ room: roomLabel(room) })}
                  >
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setRenaming(room)}>{m.programs_rooms_rename()}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setRemoving(room)}>{m.programs_rooms_remove()}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </li>
        ))}
      </ul>
      <RenameRoomDialog room={renaming} action={action} onClose={() => setRenaming(null)} />
      <RemoveRoomDialog
        room={removing}
        parts={removing == null ? [] : partsIn(removing)}
        published={published}
        day={day}
        action={action}
        onClose={() => setRemoving(null)}
      />
    </Panel>
  )
}

/** « Renommer pour cette réunion »: a name another room of the meeting has is refused, and said. */
function RenameRoomDialog({ room, action, onClose }: { room: PartRoom | null; action: string; onClose: () => void }) {
  const id = useId()
  const fetcher = useFetcher<{ ok: boolean; error?: string }>()
  const done = fetcher.state === 'idle' && fetcher.data?.ok === true
  useEffect(() => {
    if (done) onClose()
  }, [done, onClose])
  return (
    <Dialog open={room != null} onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{m.programs_rooms_rename_title({ room: room == null ? '' : roomLabel(room) })}</DialogTitle>
        </DialogHeader>
        <fetcher.Form method="post" action={action} id={`${id}-form`} className="flex flex-col gap-1.5">
          <input type="hidden" name="intent" value="rename-room" />
          <input type="hidden" name="roomId" value={room?.id ?? ''} />
          <Label htmlFor={`${id}-name`}>{m.settings_schedule_templates_room_name()}</Label>
          <Input
            id={`${id}-name`}
            name="name"
            defaultValue={room?.name ?? ''}
            maxLength={80}
            required
            aria-invalid={fetcher.data?.ok === false || undefined}
          />
          {fetcher.data?.ok === false && (
            <p role="alert" className="text-danger-text text-xs">
              {fetcher.data.error}
            </p>
          )}
        </fetcher.Form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button type="submit" form={`${id}-form`} disabled={fetcher.state !== 'idle'}>
            {m.common_save()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * « Retirer de cette réunion » (wording decided 2026-11-28): the parts that will no longer take place in the room that
 * day, who holds each, and on a published programme that they will be told their assignments are cancelled.
 */
function RemoveRoomDialog({
  room,
  parts,
  published,
  day,
  action,
  onClose,
}: {
  room: PartRoom | null
  parts: MeetingRoomsBlockProps['parts']
  published: boolean
  day: string
  action: string
  onClose: () => void
}) {
  const fetcher = useFetcher()
  const name = room == null ? '' : roomLabel(room)
  const holders = (part: MeetingRoomsBlockProps['parts'][number]) =>
    room == null ? [] : (part.place?.holders[room.id] ?? [])
  const anyone = parts.some(part => holders(part).length > 0)
  return (
    <AlertDialog open={room != null} onOpenChange={open => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{m.programs_rooms_remove_title({ room: name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {m.programs_rooms_remove_body({ count: parts.length, room: name, date: day })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {parts.length > 0 && (
          <ul className="m-0 flex list-none flex-col rounded-md border border-border p-0">
            {parts.map(part => (
              <li
                key={part.id}
                className="flex min-h-10 items-baseline justify-between gap-3 border-border border-b px-3 py-2 text-sm last:border-b-0"
              >
                <span>{part.name}</span>
                <span className="text-right text-faint text-xs">
                  {holders(part).length > 0
                    ? holders(part)
                        .map(each => each.name)
                        .join(', ')
                    : m.programs_rooms_nobody()}
                </span>
              </li>
            ))}
          </ul>
        )}
        {published && anyone && <p className="text-muted-foreground text-sm">{m.programs_rooms_remove_notified()}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (room != null) fetcher.submit({ intent: 'remove-room', roomId: room.id }, { method: 'post', action })
              onClose()
            }}
          >
            {m.programs_rooms_remove_confirm({ room: name })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
