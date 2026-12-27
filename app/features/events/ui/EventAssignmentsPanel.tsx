import { Panel } from '@unitae/ui'
import type { ReactNode } from 'react'
import { Fragment } from 'react'
import { type EventPartRooms, type PartRoomView, roomKey } from '~/features/events/model/part-room-view'
import { groupProgrammeParts, summarizeDurations } from '~/features/events/model/programme-grouping'
import * as m from '~/i18n/paraglide/messages'
import type { ExternalSpeakerLabelSource } from '~/shared/utils/external-speaker-label'
import type { AssignablePart } from './AssignPartEditor'
import { ParallelPartRows } from './ParallelPartRows'
import { PartRow } from './PartRow'
import type { PersonName } from './PersonCell'
import { durationLabel, ProgrammeSectionHead, ProgrammeTrackHead } from './ProgrammeRows'
import { PHONE_ONLY_DESCRIPTION } from './ScheduleHeading'

export interface AssignedPart extends AssignablePart {
  /** Orders the rooms inside a section. */
  trackOrder: number | null
  assignee: PersonName | null
  assistant: PersonName | null
  externalSpeaker: (ExternalSpeakerLabelSource & { archivedAt?: Date | string | null }) | null
  hasConflict: boolean
}

export interface UnassignTarget {
  type: 'part' | 'service'
  id: number
  name: string
  assigneeName: string
  /** The room freed, for a part held in several rooms; none, its only or main room. */
  roomId?: number | null
}

interface EventAssignmentsPanelProps {
  parts: AssignedPart[]
  /** The parts held in several rooms, drawn a line per room, and the copies that join a part (shown once). */
  rooms?: EventPartRooms
  /** The room open in the assignment editor, with `selectedId`. */
  selectedRoomId?: number | null
  /** The viewer may assign parts: empty slots and row actions open the assignment. */
  canAssign: boolean
  canViewPublishers: boolean
  /** Finished message per part, when there is someone to send it to. */
  shareTexts: Record<number, string>
  /** The same for each room of a part held in several, by `roomKey`. */
  roomShareTexts?: Record<string, string>
  /** The event, for the links to its parts' S-89 slips. */
  eventId: number
  /** The parts whose S-89 slip the reader may print. */
  slipKeys: readonly string[]
  /** The part open in the assignment editor, highlighted. */
  selectedId: number | null
  onAssign: (part: AssignedPart, trigger: HTMLElement, room?: PartRoomView) => void
  onUnassign: (target: UnassignTarget) => void
  /** What the empty table says instead of « Aucune partie au programme ». */
  emptyHint?: string
  /** The schedule's own heading on the event page: its title, its controls, and a first line (its responsible). */
  /** `description`: a line under the title, in the header (the schedule's responsible). */
  heading?: {
    title: ReactNode
    actions?: ReactNode
    description?: ReactNode
    intro?: ReactNode
    /** On a phone, the section's buttons below its rows. */
    foot?: ReactNode
  }
}

/**
 * The programme as a table of who does what: the parts in their sections and rooms, and the people in each slot. On
 * a phone each row becomes a small grid: the part, its duration and actions, then the people under it with their
 * slot's label.
 */
export function EventAssignmentsPanel({
  parts: allParts,
  rooms = { rooms: {}, joined: [] },
  selectedRoomId = null,
  canAssign,
  canViewPublishers,
  shareTexts,
  roomShareTexts = {},
  eventId,
  slipKeys,
  selectedId,
  onAssign,
  onUnassign,
  emptyHint,
  heading,
}: EventAssignmentsPanelProps) {
  // A part held in several rooms is one line, its rooms under it (board « TourA-Salles-Reunion »): its copies are not
  // parts of their own, and it sits under no room heading.
  const parts = allParts
    .filter(part => !rooms.joined.includes(part.id))
    .map(part => (rooms.rooms[part.id] != null ? { ...part, track: '', trackOrder: null } : part))
  const sections = groupProgrammeParts(parts)
  const rowProps = { canAssign, canViewPublishers, onUnassign }
  // A room's slip prints that room's people and its box (`room`); a part for everyone needs none.
  const slipOf = (id: number, roomId?: number | null) =>
    slipKeys.includes(roomKey({ itemId: id, roomId: roomId ?? null }))
      ? `/programs/events/${eventId}/parts/${id}/slip${roomId != null ? `?room=${roomId}` : ''}`
      : undefined

  return (
    <Panel
      title={heading?.title ?? m.programs_view_spiritual_program()}
      actions={heading?.actions}
      description={heading?.description}
      className={PHONE_ONLY_DESCRIPTION}
      footer={
        parts.length > 0 && (
          <>
            <span>{m.programs_edit_parts({ count: parts.length })}</span>
            <span className="tabular-nums">{durationLabel(summarizeDurations(parts), true)}</span>
          </>
        )
      }
    >
      {heading?.intro && <div className="border-border border-b empty:hidden">{heading.intro}</div>}
      {parts.length === 0 ? (
        <p className="px-4.5 py-6 text-muted-foreground text-sm">{emptyHint ?? m.dashboard_meeting_no_parts()}</p>
      ) : (
        <table className="w-full table-fixed border-collapse text-sm max-md:block">
          <caption className="sr-only">{m.programs_view_spiritual_program()}</caption>
          <thead className="max-md:sr-only">
            <tr className="h-8.5 border-border border-b text-left text-faint">
              <th scope="col" className="pl-4.5 font-medium">
                {m.programs_view_part_col()}
              </th>
              <th scope="col" className="w-[5.5rem] px-1.5 text-right font-medium">
                {m.programs_view_duration_col()}
              </th>
              <th scope="col" className="w-[27%] px-3 font-medium">
                {m.programs_view_speaker_col()}
              </th>
              <th scope="col" className="w-[27%] px-3 font-medium">
                {m.programs_view_reader_col()}
              </th>
              <th scope="col" className="w-[7.5rem] pr-4.5">
                <span className="sr-only">{m.common_actions()}</span>
              </th>
            </tr>
          </thead>
          <tbody className="max-md:block">
            {sections.map((section, index) => (
              <Fragment key={`section-${section.section || index}`}>
                {section.section && (
                  <tr className="max-md:block">
                    <td colSpan={5} className="p-0 max-md:block">
                      <ProgrammeSectionHead
                        section={section.section}
                        parts={section.tracks.flatMap(track => track.parts)}
                      />
                    </td>
                  </tr>
                )}
                {section.tracks.map(track => (
                  <Fragment key={`track-${track.parts[0]?.id ?? track.track}`}>
                    {track.track !== '' && (
                      <tr className="max-md:block">
                        <td colSpan={5} className="p-0 max-md:block">
                          <ProgrammeTrackHead track={track.track} count={track.parts.length} className="pl-4.5" />
                        </td>
                      </tr>
                    )}
                    {track.parts.map(part => {
                      const inRooms = rooms.rooms[part.id]
                      return inRooms != null ? (
                        <ParallelPartRows
                          key={part.id}
                          part={part}
                          rooms={inRooms}
                          isSelected={room => room.itemId === selectedId && room.roomId === selectedRoomId}
                          shareTexts={roomShareTexts}
                          slipOf={slipOf}
                          onAssign={onAssign}
                          {...rowProps}
                        />
                      ) : (
                        <PartRow
                          key={part.id}
                          part={part}
                          indented={track.track !== ''}
                          selected={part.id === selectedId}
                          shareText={shareTexts[part.id]}
                          slipHref={slipOf(part.id)}
                          onAssign={trigger => onAssign(part, trigger)}
                          {...rowProps}
                        />
                      )
                    })}
                  </Fragment>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {heading?.foot && (
        <div className="flex flex-wrap items-center gap-2 border-border border-t px-4.5 py-3 md:hidden empty:hidden">
          {heading.foot}
        </div>
      )}
    </Panel>
  )
}
