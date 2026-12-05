import { type CSSProperties, type ReactNode, useRef, useState } from 'react'
import { Link } from 'react-router'

import { formatDays } from '~/features/events/model/event-days'
import type { ProgrammeRowData } from '~/features/events/model/programme-list.type'
import {
  type BandBlock,
  type CalendarMarks,
  marksOf,
  type TimedBlock,
  type Together,
} from '~/features/events/model/week-calendar'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/shared/ui/dropdown-menu'
import { formatEventDate, formatEventTime } from '~/shared/utils/event-time'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { cn } from '~/shared/utils/utils'

/** A block shorter than this is drawn on one line: its name and its hours, the rest left to its border. */
const ONE_LINE_HEIGHT = 40

/** Its state in words, as its border and ground draw it (the rule: a state is a shape and a label). */
function stateWords(marks: CalendarMarks): string[] {
  return [
    ...(marks.draft ? [m.programs_calendar_draft()] : []),
    ...(marks.noSchedule ? [m.programs_calendar_no_schedule()] : []),
  ]
}

/** Group names in capitals (formatGroupName), in alphabetical order. */
function groupNames(groups: readonly string[]): string[] {
  return groups.map(formatGroupName).sort((a, b) => a.localeCompare(b, getLocale()))
}

/** The events of a merged block in the alphabetical order of their groups, as the block names them. */
function byGroupName(together: Together<ProgrammeRowData>): Together<ProgrammeRowData> {
  const name = (groups: readonly string[]) => groupNames(groups).join(', ')
  return [...together].sort((a, b) => name(a.groups).localeCompare(name(b.groups), getLocale()))
}

/** What a block says beside its name: its hours when it has some, the groups it merges (« 2 groupes : NORD, SUD »), its state. */
export function details(
  block: { together: Together<ProgrammeRowData>; marks: CalendarMarks },
  hours?: string,
): string[] {
  const groups = groupNames([...new Set(block.together.flatMap(each => each.groups))])
  return [
    ...(hours == null ? [] : [hours]),
    ...(groups.length > 0 ? [m.programs_calendar_groups({ count: groups.length, names: groups.join(', ') })] : []),
    ...stateWords(block.marks),
  ]
}

/**
 * A block's frame: its type's colour on its left edge (the list's dot), dashed while a schedule seen is a draft, a grey
 * ground while none is seen (TourB-Calendrier). The colour is the type's own, chosen in Réglages; text never wears it.
 */
export function frame(row: ProgrammeRowData, marks: CalendarMarks): { className: string; style: CSSProperties } {
  return {
    className: cn(
      'border-border block overflow-hidden rounded-md border border-l-[3px] text-left text-xs leading-tight outline-none',
      'focus-visible:ring-ring/50 transition-colors duration-(--u-duration-fast) focus-visible:ring-[3px]',
      marks.draft && 'border-dashed',
      marks.noSchedule ? 'bg-hover hover:bg-selected' : 'bg-surface hover:bg-hover',
    ),
    style: {
      borderLeftColor: row.kind?.color ?? 'var(--color-border-strong)',
      borderLeftStyle: 'solid',
    },
  }
}

const eventPath = (row: ProgrammeRowData) => `/programs/events/${row.id}`

/**
 * What clicking a block does: open its event, or, for events for groups merged into one block, a small menu with one
 * line per event, named by its groups (user, 2026-12-04).
 */
export function Opener({
  together,
  label,
  className,
  style,
  children,
}: {
  together: Together<ProgrammeRowData>
  label: string
  className: string
  style: CSSProperties
  children: ReactNode
}) {
  const [first] = together
  if (first == null) return null
  if (together.length === 1) {
    return (
      <Link to={eventPath(first.row)} aria-label={label} className={className} style={style}>
        {children}
      </Link>
    )
  }
  return (
    <GroupsMenu together={together} label={label} className={className} style={style}>
      {children}
    </GroupsMenu>
  )
}

/**
 * A merged block's menu of groups. Radix opens a menu on `pointerdown`, before a phone knows a tap from the start of a
 * scroll, and a full-width row lies in the thumb's way: a finger opens it on click instead, once lifted as a tap. A
 * mouse and the keyboard keep Radix's own handling.
 */
function GroupsMenu({
  together,
  label,
  className,
  style,
  children,
}: {
  together: Together<ProgrammeRowData>
  label: string
  className: string
  style: CSSProperties
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const touched = useRef(false)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        asChild
        onPointerDown={event => {
          touched.current = event.pointerType === 'touch'
          // Prevented, Radix leaves this press alone.
          if (touched.current) event.preventDefault()
        }}
        onClick={() => {
          if (!touched.current) return
          touched.current = false
          setOpen(value => !value)
        }}
      >
        <button type="button" aria-label={label} className={className} style={style}>
          {children}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {byGroupName(together).map(({ row, groups }) => (
          <DropdownMenuItem key={row.id} asChild>
            <Link to={eventPath(row)}>
              {groupNames(groups).join(', ')}
              {marksOf(row).draft && <span className="text-muted-foreground"> · {m.programs_calendar_draft()}</span>}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** An event of hours (or events for groups at the same hours) at its place in its day: its name, then its details. */
export function TimedBlockView({
  block,
  top,
  height,
  timeZone,
}: {
  block: TimedBlock<ProgrammeRowData>
  top: number
  height: number
  timeZone: string
}) {
  const { row, marks, column, columns } = block
  const locale = getLocale()
  const hours = `${formatEventTime(row.startDate, timeZone, locale)}–${formatEventTime(row.endDate, timeZone, locale)}`
  const detail = details(block, hours).join(' · ')
  const day = formatEventDate(row.startDate, timeZone, locale, { weekday: 'long', day: 'numeric', month: 'long' })
  const { className, style } = frame(row, marks)
  return (
    <Opener
      together={block.together}
      label={`${row.name}, ${day}, ${detail}`}
      // A column from the top, the button of a merged block included, which would centre its content.
      className={cn(className, 'absolute flex flex-col justify-start px-1.5 py-1')}
      style={{
        ...style,
        top,
        height,
        left: `calc(${(column / columns) * 100}% + 2px)`,
        width: `calc(${100 / columns}% - 4px)`,
      }}
    >
      {height < ONE_LINE_HEIGHT ? (
        <span className="block truncate">
          <span className="text-foreground font-medium">{row.name}</span>{' '}
          <span className="text-muted-foreground">{hours}</span>
        </span>
      ) : (
        <>
          <span className="text-foreground block truncate font-medium">{row.name}</span>
          <span className="text-muted-foreground block truncate">{detail}</span>
        </>
      )}
    </Opener>
  )
}

/** An event of whole days across the band, its corners squared where it goes on beyond the week. */
export function BandBlockView({ block, timeZone }: { block: BandBlock<ProgrammeRowData>; timeZone: string }) {
  const { row, marks, column, span, lane, continued, goesOn } = block
  const locale = getLocale()
  const days = formatDays(row.startDate, row.endDate, timeZone, locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
  const rest = details(block)
  const { className, style } = frame(row, marks)
  return (
    <Opener
      together={block.together}
      label={[row.name, days, ...rest].join(', ')}
      className={cn(
        className,
        'text-foreground mx-1 truncate px-2 py-1 font-medium',
        continued && 'ml-0 rounded-l-none',
        goesOn && 'mr-0 rounded-r-none',
      )}
      style={{ ...style, gridColumn: `${column + 1} / span ${span}`, gridRow: lane + 1 }}
    >
      {row.name}
      {rest.length > 0 && <span className="text-muted-foreground font-normal"> · {rest.join(' · ')}</span>}
    </Opener>
  )
}
