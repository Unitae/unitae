import { FileDown, UserPlus, X } from 'lucide-react'
import { resolvePartCapability } from '~/features/events/model/part-capability'
import { partReaderLabel, partSpeakerLabel } from '~/features/events/model/part-labels'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { externalSpeakerLabel } from '~/shared/utils/external-speaker-label'
import { cn } from '~/shared/utils/utils'
import type { AssignedPart, UnassignTarget } from './EventAssignmentsPanel'
import { PersonCell, personName } from './PersonCell'
import { ROW_REVEAL } from './ProgrammeRows'
import { ShareAssignmentButton } from './ShareAssignmentButton'

// A part's row on the meeting page: its name and duration, the people in its slots, its actions. For a part held in
// several rooms, a row per room: the room's name in the place of the part's, no duration (the
// part's line has it), the room's people, and actions on that room.

/** The part's name and subject, or the room's name on a room's line. */
function PartName({ part, room }: { part: AssignedPart; room?: string }) {
  if (room != null) return <div className="text-muted-foreground md:truncate">{room}</div>
  return (
    <>
      <div className="md:truncate">{part.name}</div>
      {part.topic && <div className="truncate text-faint text-xs">{part.topic}</div>}
    </>
  )
}

/** A part's duration, « — » (said « sans durée ») when it has none. */
export function PartDuration({ minutes }: { minutes: number | null }) {
  if (minutes != null) return <>{m.programme_section_total_min({ minutes: String(minutes) })}</>
  return (
    <>
      <span aria-hidden="true" className="text-faint">
        —
      </span>
      <span className="sr-only">{m.programs_edit_no_duration()}</span>
    </>
  )
}

export interface PartRowProps {
  part: AssignedPart
  /** The room this row is, for a part held in several rooms: its name in the place of the part's. */
  room?: string
  indented: boolean
  selected: boolean
  canAssign: boolean
  canViewPublishers: boolean
  shareText: string | undefined
  slipHref: string | undefined
  onAssign: (trigger: HTMLElement) => void
  onUnassign: (target: UnassignTarget) => void
}

export function PartRow({
  part,
  room,
  indented,
  selected,
  canAssign,
  canViewPublishers,
  shareText,
  slipHref,
  onAssign,
  onUnassign,
}: PartRowProps) {
  const capability = resolvePartCapability(part, part.preset)
  const assigned = part.externalSpeaker
    ? externalSpeakerLabel(part.externalSpeaker)
    : part.assignee
      ? personName(part.assignee)
      : null
  // Only a kind that names a second person makes it a slot to fill: a kind done by one person has none, and a part
  // without a kind merely allows one. Both leave the cell empty rather than show a gap. Someone already in it stays.
  const secondExpected = part.preset?.hasReaderSlot === true || part.assistantId != null
  const assign = canAssign ? onAssign : undefined

  return (
    <tr
      data-selected={selected || undefined}
      className={cn(
        'group/row border-border border-b transition-colors last:border-b-0 hover:bg-hover',
        'max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto_auto] max-md:items-center max-md:gap-x-3 max-md:gap-y-1.5 max-md:px-4.5 max-md:py-2.5',
        indented && 'max-md:pl-10',
        selected && 'bg-selected hover:bg-selected',
      )}
    >
      <td
        className={cn(
          'h-11 min-w-0 py-1.5 md:pl-4.5',
          indented && 'md:pl-10',
          'max-md:order-1 max-md:h-auto max-md:p-0',
        )}
      >
        <PartName part={part} room={room} />
      </td>
      <td className="whitespace-nowrap px-1.5 text-right text-muted-foreground tabular-nums max-md:order-2 max-md:p-0">
        {/* A room's line has none of its own: the part's line has it. */}
        {room == null && <PartDuration minutes={part.durationMin} />}
      </td>
      <td className="px-3 max-md:order-4 max-md:col-span-3 max-md:flex max-md:items-center max-md:gap-3 max-md:p-0">
        <span className="w-24 flex-none text-faint text-xs md:hidden">{partSpeakerLabel(capability)}</span>
        <PersonCell
          person={part.assignee}
          personId={part.assigneeId}
          external={part.externalSpeaker}
          conflict={part.hasConflict}
          linkToPublisher={canViewPublishers}
          onAssign={assign}
        />
      </td>
      <td
        className={cn(
          'px-3 max-md:order-5 max-md:col-span-3 max-md:flex max-md:items-center max-md:gap-3 max-md:p-0',
          !secondExpected && 'max-md:hidden',
        )}
      >
        {secondExpected && (
          <>
            <span className="w-24 flex-none text-faint text-xs md:hidden">{partReaderLabel(capability)}</span>
            <PersonCell
              person={part.assistant}
              personId={part.assistantId}
              linkToPublisher={canViewPublishers}
              onAssign={assign}
            />
          </>
        )}
      </td>
      <td className="pr-4.5 max-md:order-3 max-md:p-0">
        <div className={cn('flex justify-end gap-0.5 pointer-coarse:gap-2', selected ? 'opacity-100' : ROW_REVEAL)}>
          {canAssign && (
            <PartActions
              part={part}
              label={room != null ? m.programs_view_part_in_room({ part: part.name, room }) : part.name}
              assigned={assigned}
              shareText={shareText}
              slipHref={slipHref}
              onAssign={onAssign}
              onUnassign={onUnassign}
            />
          )}
        </div>
      </td>
    </tr>
  )
}

function PartActions({
  part,
  label,
  assigned,
  shareText,
  slipHref,
  onAssign,
  onUnassign,
}: {
  part: AssignedPart
  /** What the row's actions are named after: the part, or the part in its room. */
  label: string
  /** Who is in the main slot, when someone is. */
  assigned: string | null
  shareText: string | undefined
  slipHref: string | undefined
  onAssign: (trigger: HTMLElement) => void
  onUnassign: (target: UnassignTarget) => void
}) {
  return (
    <>
      {slipHref && assigned && (
        <Button variant="ghost" size="icon-sm" className="size-7 max-md:size-11" asChild>
          {/* A plain anchor without `download`: the route's Content-Disposition saves the PDF, and a refusal (session
              ended, programme withdrawn) opens the page it redirects to instead of being saved as an HTML file. */}
          <a
            href={slipHref}
            aria-label={m.slip_download_label({ name: assigned })}
            title={m.slip_download_label({ name: assigned })}
          >
            <FileDown className="size-3.5" />
          </a>
        </Button>
      )}
      {shareText && assigned && (
        <ShareAssignmentButton
          text={shareText}
          label={m.programs_share_button_label({ name: assigned })}
          className="size-7 max-md:size-11"
        />
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-7 max-md:size-11"
        aria-label={m.programs_view_assign_item({ name: label })}
        onClick={event => onAssign(event.currentTarget)}
      >
        <UserPlus className="size-3.5" />
      </Button>
      {assigned && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 max-md:size-11 text-muted-foreground hover:text-destructive"
          aria-label={m.programs_view_unassign_item({ name: label })}
          onClick={() =>
            onUnassign({ type: 'part', id: part.id, name: label, assigneeName: assigned, roomId: part.roomId ?? null })
          }
        >
          <X className="size-3.5" />
        </Button>
      )}
    </>
  )
}
