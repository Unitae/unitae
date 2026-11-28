import type { PartRoomView } from '~/features/events/model/part-room-view'
import * as m from '~/i18n/paraglide/messages'
import type { AssignedPart, UnassignTarget } from './EventAssignmentsPanel'
import { PartRow } from './PartRow'
import { partInRoom } from './part-room-target'

// A part held in several rooms at the same time (parallel rooms R4, board « TourA-Salles-Reunion »): one line for the
// part, its name, subject and duration, then a line per room with its people and its own actions.

interface ParallelPartRowsProps {
  part: AssignedPart
  rooms: PartRoomView[]
  isSelected: (room: PartRoomView) => boolean
  canAssign: boolean
  canViewPublishers: boolean
  shareTexts: Record<number, string>
  slipOf: (itemId: number) => string | undefined
  onAssign: (part: AssignedPart, trigger: HTMLElement, room?: PartRoomView) => void
  onUnassign: (target: UnassignTarget) => void
}

export function ParallelPartRows({
  part,
  rooms,
  isSelected,
  shareTexts,
  slipOf,
  onAssign,
  ...rowProps
}: ParallelPartRowsProps) {
  return (
    <>
      <tr className="border-border border-b max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:px-4.5 max-md:pt-2.5 max-md:pb-1">
        <td className="h-11 min-w-0 py-1.5 md:pl-4.5 max-md:h-auto max-md:p-0">
          <div className="md:truncate">{part.name}</div>
          <div className="truncate text-faint text-xs">
            {[part.topic, m.programs_view_part_rooms({ count: rooms.length })].filter(Boolean).join(' · ')}
          </div>
        </td>
        <td className="whitespace-nowrap px-1.5 text-right text-muted-foreground tabular-nums max-md:p-0">
          {part.durationMin != null && m.programme_section_total_min({ minutes: String(part.durationMin) })}
        </td>
        <td className="max-md:hidden" />
        <td className="max-md:hidden" />
        <td className="max-md:hidden" />
      </tr>
      {rooms.map(room => {
        const held = partInRoom(part, room)
        // A room's share text and S-89 slip are its item's: a copy's own, the part's for its main room (per room from R4
        // in a later step).
        const own = room.itemId !== part.id || room.isMain
        return (
          <PartRow
            key={`${room.itemId}-${room.roomId ?? 'copy'}`}
            part={held}
            room={room.room}
            indented
            selected={isSelected(room)}
            shareText={own ? shareTexts[room.itemId] : undefined}
            slipHref={own ? slipOf(room.itemId) : undefined}
            onAssign={trigger => onAssign(held, trigger, room)}
            {...rowProps}
          />
        )
      })}
    </>
  )
}
