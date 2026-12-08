import type { WeekCellEntry, WeekDetail, WeekFormat, WeekGroupDetail } from '~/features/display-board/model/week-agenda'
import * as m from '~/i18n/paraglide/messages'
import { cn } from '~/shared/utils/utils'
import { displayedLines, formatWord, holderLineText, type WeekReading } from './week-agenda-text'

// One cell of the « Agenda hebdomadaire » on the screen: the time, the answers, the format (a mark and its word), then who
// holds each task. The « Par groupe » cell lists the groups of its slot. The changes to come are listed under the grid,
// so a cell only states what is in force today.

/** The format's mark: a filled square (on site), half-filled (hybrid), an outline (videoconference). Drawn in the accent. */
export function FormatMark({ format }: { format: WeekFormat }) {
  return (
    <svg
      className="board-accent mr-1 inline-block size-2.5 shrink-0 align-[-1px] print:text-black"
      viewBox="0 0 9 9"
      aria-hidden="true"
    >
      <rect
        x="0.5"
        y="0.5"
        width="8"
        height="8"
        fill={format === 'on-site' ? 'currentColor' : 'none'}
        stroke="currentColor"
      />
      {format === 'hybrid' && <rect x="0.5" y="0.5" width="4" height="8" fill="currentColor" />}
    </svg>
  )
}

/** The format line: its mark, then its word, which stays for a black-and-white print. */
export function FormatLine({ format }: { format: WeekFormat | null }) {
  if (format == null) return null
  return (
    <p className="m-0 flex items-center font-semibold">
      <FormatMark format={format} />
      {formatWord(format)}
    </p>
  )
}

function DetailBody({
  detail,
  reading,
}: {
  detail: Pick<WeekDetail, 'lines' | 'format' | 'holders'>
  reading: WeekReading
}) {
  return (
    <>
      {displayedLines(detail.lines, detail.format).map(line => (
        <p key={line} className="m-0">
          {line}
        </p>
      ))}
      <FormatLine format={detail.format} />
      {detail.holders.map(line => (
        <p key={holderLineText(line, reading)} className="text-muted-foreground m-0">
          {holderLineText(line, reading)}
        </p>
      ))}
    </>
  )
}

function RuleCell({ entry, reading }: { entry: Extract<WeekCellEntry, { kind: 'rule' }>; reading: WeekReading }) {
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      {entry.title && <p className="m-0 font-semibold">{entry.title}</p>}
      {entry.time && <p className="m-0 font-semibold tabular-nums">{entry.time}</p>}
      <DetailBody detail={entry} reading={reading} />
    </div>
  )
}

function GroupCell({ entry, reading }: { entry: Extract<WeekCellEntry, { kind: 'groups' }>; reading: WeekReading }) {
  const mine = reading.screen ? (entry.groups.find(group => group.mine) ?? null) : null
  const others = entry.groups.filter(group => group !== mine)
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      {entry.title && <p className="m-0 font-semibold">{entry.title}</p>}
      <p className="m-0 font-semibold">{m.board_week_by_group()}</p>
      {mine == null ? <GroupCommon entry={entry} reading={reading} /> : <MyGroup group={mine} reading={reading} />}
      {others.length > 0 && (
        <p className="text-muted-foreground m-0 text-xs">
          {m.board_week_by_group_others({ groups: others.map(group => group.name).join(', ') })}
        </p>
      )}
    </div>
  )
}

function GroupCommon({ entry, reading }: { entry: Extract<WeekCellEntry, { kind: 'groups' }>; reading: WeekReading }) {
  if (entry.common != null) {
    return (
      <>
        {entry.common.time && <p className="m-0 tabular-nums">{entry.common.time}</p>}
        <DetailBody detail={{ ...entry.common, holders: [] }} reading={reading} />
      </>
    )
  }
  return (
    <>
      {entry.groups.map(group => (
        <p key={group.id} className="m-0">
          {group.name} · {group.time}
        </p>
      ))}
    </>
  )
}

function MyGroup({ group, reading }: { group: WeekGroupDetail; reading: WeekReading }) {
  return (
    <>
      <p className="m-0 font-semibold">
        <span
          className="bg-primary mr-1.5 inline-block size-1.5 rounded-full align-[2px] print:hidden"
          aria-hidden="true"
        />
        {m.board_week_my_group()} · {group.name}
      </p>
      {group.time && <p className="m-0 font-semibold tabular-nums">{group.time}</p>}
      <DetailBody detail={group} reading={reading} />
    </>
  )
}

/** What a cell shows, as its key: its title and its first line, or its groups. */
function cellKey(entry: WeekCellEntry): string {
  return entry.kind === 'rule'
    ? `${entry.title ?? ''}|${entry.time ?? ''}|${entry.lines.join('|')}`
    : entry.groups.map(group => group.name).join('|')
}

export function WeekCellList({
  entries,
  reading,
  className,
}: {
  entries: WeekCellEntry[]
  reading: WeekReading
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {entries.map(entry =>
        entry.kind === 'rule' ? (
          <RuleCell key={cellKey(entry)} entry={entry} reading={reading} />
        ) : (
          <GroupCell key={cellKey(entry)} entry={entry} reading={reading} />
        ),
      )}
    </div>
  )
}
