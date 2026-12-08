import { CalendarDays } from 'lucide-react'
import type { ReactNode } from 'react'
import { textBlockOf } from '~/features/display-board/model/events-list-sheet'
import type { WeekDay, WeekPart } from '~/features/display-board/model/week-agenda'
import {
  type WeekDateLabels,
  weekDateLabels,
  weekdayHeading,
  weekdayLabel,
} from '~/features/display-board/model/week-agenda-dates'
import type { WeekAgendaDocument } from '~/features/display-board/server/week-agenda-document.server'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { EmptyState } from '~/shared/ui/EmptyState'
import { partCells, WeekCellList } from './WeekAgendaCells'
import { changeText, partLabel, type WeekReading } from './week-agenda-text'

// The « Agenda hebdomadaire » on the board screen: the plan the printed sheet draws (week-agenda-document), a grid of
// day × part of the day from tablet up, one line a day on a phone, then the one-time changes, the legend and the text.

export function WeekAgendaView({ doc }: { doc: WeekAgendaDocument }) {
  const { plan, today, canAct } = doc
  const locale = getLocale()
  const dates = weekDateLabels(today, locale)
  const reading: WeekReading = { screen: true, canAct }
  if (plan.days.every(day => day.empty) && plan.changes.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={m.board_week_empty_title()}
        description={m.board_week_empty_description()}
      />
    )
  }
  const blocks = textBlockOf(doc.text)
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 md:p-6">
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-foreground border-b">
              <th className="w-28 px-2 py-1.5 text-left font-semibold" />
              {plan.parts.map(part => (
                <th key={part} className="px-2 py-1.5 text-left font-semibold">
                  {partLabel(part)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {plan.days.map(day => (
              <DayRows
                key={day.weekDay}
                day={day}
                parts={plan.parts}
                dayName={weekdayHeading(day.weekDay, locale)}
                reading={reading}
                dates={dates}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-3 md:hidden">
        <PhoneDays days={plan.days} parts={plan.parts} locale={locale} dates={dates} reading={reading} />
      </div>
      {plan.changes.length > 0 && (
        <section className="border-foreground flex flex-col gap-2 border-t pt-3 text-sm">
          <h2 className="m-0 text-base font-semibold">
            {m.board_week_changes_title({ date: dates.startsOn(plan.horizonEnd) })}
          </h2>
          {plan.changes.map(change => (
            <p key={`${change.kind}-${change.day}-${change.group ?? ''}`} className="m-0">
              {changeText(change, dates)}
            </p>
          ))}
        </section>
      )}
      <div className="flex flex-col gap-2 text-sm">
        <p className="m-0">{m.board_week_legend_parts()}</p>
        {blocks.map(block =>
          block.kind === 'list' ? (
            <ul key={block.id} className="m-0 list-disc pl-5">
              {block.items.map(item => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : (
            <p key={block.id} className="m-0 whitespace-pre-line">
              {block.text}
            </p>
          ),
        )}
      </div>
    </div>
  )
}

function DayRows({
  day,
  parts,
  dayName,
  reading,
  dates,
}: {
  day: WeekDay
  parts: WeekPart[]
  dayName: string
  reading: WeekReading
  dates: WeekDateLabels
}) {
  if (day.empty) {
    return (
      <tr className="border-border border-b">
        <th scope="row" className="px-2 py-2 text-left align-top font-bold">
          {dayName}
        </th>
        <td colSpan={Math.max(1, parts.length)} className="text-muted-foreground px-2 py-2">
          {m.board_week_no_meeting()}
        </td>
      </tr>
    )
  }
  const cells = partCells(day, parts)
  const timed = cells.some(entries => entries.length > 0)
  return (
    <>
      {day.untimed.length > 0 && (
        <tr className={timed ? undefined : 'border-border border-b'}>
          <th scope="row" className="px-2 py-2 text-left align-top font-bold">
            {dayName}
          </th>
          <td colSpan={Math.max(1, parts.length)} className="px-2 py-2 align-top">
            <WeekCellList entries={day.untimed} dates={dates} reading={reading} />
          </td>
        </tr>
      )}
      {timed && (
        <tr className="border-border border-b">
          <th scope="row" className="px-2 py-2 text-left align-top font-bold">
            {day.untimed.length > 0 ? null : dayName}
          </th>
          {cells.map((entries, index) => (
            <td key={parts[index]} className="px-2 py-2 align-top">
              {entries.length > 0 && <WeekCellList entries={entries} dates={dates} reading={reading} />}
            </td>
          ))}
        </tr>
      )}
    </>
  )
}

function PhoneDays({
  days,
  parts,
  locale,
  dates,
  reading,
}: {
  days: WeekDay[]
  parts: WeekPart[]
  locale: string
  dates: WeekDateLabels
  reading: WeekReading
}) {
  const out: ReactNode[] = []
  let idle: string[] = []
  const flushIdle = () => {
    if (idle.length === 0) return
    out.push(
      <p key={`idle-${idle[0]}`} className="text-muted-foreground m-0 text-sm">
        {m.board_week_no_meeting_days({ days: idle.join(', ') })}
      </p>,
    )
    idle = []
  }
  for (const day of days) {
    const name = weekdayLabel(day.weekDay, locale)
    if (day.empty) {
      idle.push(name)
      continue
    }
    flushIdle()
    const entries = [...day.untimed, ...parts.flatMap(part => day.parts[part] ?? [])]
    out.push(
      <section key={day.weekDay} className="border-border flex flex-col gap-2 border-b pb-3">
        <h2 className="m-0 text-base font-bold capitalize">{name}</h2>
        <WeekCellList entries={entries} dates={dates} reading={reading} />
      </section>,
    )
  }
  flushIdle()
  return <>{out}</>
}
