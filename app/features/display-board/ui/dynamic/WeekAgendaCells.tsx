import type { WeekCellEntry, WeekDay, WeekPart } from '~/features/display-board/model/week-agenda'
import type { WeekDateLabels } from '~/features/display-board/model/week-agenda-dates'
import * as m from '~/i18n/paraglide/messages'
import { cn } from '~/shared/utils/utils'
import { groupReading, moreLabel, ruleReading, type WeekReading } from './week-agenda-text'

// One cell of the « Agenda hebdomadaire » on the screen: a repetition, or the « Par groupe » cell. Two changes to come
// show; the rest unfold under « + N autres ».

const SHOWN_CHANGES = 2

function Changes({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null
  const shown = lines.slice(0, SHOWN_CHANGES)
  const rest = lines.slice(SHOWN_CHANGES)
  return (
    <div className="border-border mt-1 flex flex-col gap-0.5 border-t pt-1 text-xs">
      {shown.map(line => (
        <p key={line} className="text-muted-foreground m-0">
          {line}
        </p>
      ))}
      {rest.length > 0 && (
        <details className="text-brand-text">
          <summary className="cursor-pointer font-semibold">{moreLabel(rest.length)}</summary>
          {rest.map(line => (
            <p key={line} className="text-muted-foreground m-0">
              {line}
            </p>
          ))}
        </details>
      )}
    </div>
  )
}

function RuleCell({
  entry,
  dates,
  reading,
}: {
  entry: Extract<WeekCellEntry, { kind: 'rule' }>
  dates: WeekDateLabels
  reading: WeekReading
}) {
  const view = ruleReading(entry, dates, reading)
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      {view.title && <p className="m-0 font-semibold">{view.title}</p>}
      {view.startsOn && <p className="text-muted-foreground m-0 text-xs">{view.startsOn}</p>}
      {view.time && <p className="m-0 font-semibold tabular-nums">{view.time}</p>}
      {view.lines.map(line => (
        <p key={line} className="m-0">
          {line}
        </p>
      ))}
      {view.conductors.length > 0 && <p className="text-muted-foreground m-0">{view.conductors.join(', ')}</p>}
      <Changes lines={view.changes} />
      {view.endsOn && <p className="text-muted-foreground m-0 text-xs">{view.endsOn}</p>}
    </div>
  )
}

function GroupCell({
  entry,
  dates,
  reading,
}: {
  entry: Extract<WeekCellEntry, { kind: 'groups' }>
  dates: WeekDateLabels
  reading: WeekReading
}) {
  const view = groupReading(entry, dates, reading)
  if (view.mine == null) {
    return (
      <div className="flex flex-col gap-0.5 text-sm">
        {entry.title && <p className="m-0 font-semibold">{entry.title}</p>}
        <p className="m-0 font-semibold">{m.board_week_by_group()}</p>
        {view.common?.time && <p className="m-0 tabular-nums">{view.common.time}</p>}
        {view.common?.lines.map(line => (
          <p key={line} className="m-0">
            {line}
          </p>
        ))}
      </div>
    )
  }
  const mine = view.mine
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      {entry.title && <p className="m-0 font-semibold">{entry.title}</p>}
      <p className="m-0 font-semibold">
        <span
          className="bg-primary mr-1.5 inline-block size-1.5 rounded-full align-[2px] print:hidden"
          aria-hidden="true"
        />
        {m.board_week_my_group()} · {mine.name}
      </p>
      {mine.time && <p className="m-0 font-semibold tabular-nums">{mine.time}</p>}
      {mine.lines.map(line => (
        <p key={line} className="m-0">
          {line}
        </p>
      ))}
      {mine.conductors.length > 0 && <p className="text-muted-foreground m-0">{mine.conductors.join(', ')}</p>}
      <Changes lines={mine.changes} />
      {view.others.length > 0 && (
        <p className="text-muted-foreground m-0 text-xs">
          {m.board_week_by_group_others({ groups: view.others.join(', ') })}
        </p>
      )}
    </div>
  )
}

export function WeekCellList({
  entries,
  dates,
  reading,
  className,
}: {
  entries: WeekCellEntry[]
  dates: WeekDateLabels
  reading: WeekReading
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {entries.map(entry =>
        entry.kind === 'rule' ? (
          <RuleCell key={cellKey(entry)} entry={entry} dates={dates} reading={reading} />
        ) : (
          <GroupCell key={cellKey(entry)} entry={entry} dates={dates} reading={reading} />
        ),
      )}
    </div>
  )
}

/** The part columns a day's timed cells take, by the parts shown. */
export function partCells(day: WeekDay, parts: WeekPart[]) {
  return parts.map(part => day.parts[part] ?? [])
}

/** A stable key for a cell: what it shows, not its place in the list. */
function cellKey(entry: WeekCellEntry): string {
  return entry.kind === 'rule'
    ? `rule|${entry.title ?? ''}|${entry.time ?? ''}|${entry.lines.join('|')}`
    : `groups|${entry.groups.map(group => group.name).join('|')}`
}
