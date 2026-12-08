import { CalendarDays } from 'lucide-react'
import { textBlockOf } from '~/features/display-board/model/events-list-sheet'
import type { WeekDay, WeekPart } from '~/features/display-board/model/week-agenda'
import { weekDateLabels, weekdayHeading, weekdayLabel } from '~/features/display-board/model/week-agenda-dates'
import type { WeekLayout } from '~/features/display-board/model/week-agenda-sheet'
import type { WeekAgendaDocument } from '~/features/display-board/server/week-agenda-document.server'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { EmptyState } from '~/shared/ui/EmptyState'
import { cn } from '~/shared/utils/utils'
import { FormatMark, WeekCellList } from './WeekAgendaCells'
import { changeText, legendLines, partLabel, type WeekReading, weekendLabel } from './week-agenda-text'

// The « Agenda hebdomadaire » on the board screen: the plan the printed sheet draws (week-agenda-document). A grid of day ×
// part of the day with its four columns from tablet up, a list by day on a phone (empty parts hidden), then the changes to
// come, the legend and the text block.

export function WeekAgendaView({ doc, layout }: { doc: WeekAgendaDocument; layout: WeekLayout }) {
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
  const merged = plan.weekendShared
  const rows = plan.days.filter(day => !merged || day.weekDay !== 0)
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 md:p-6">
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full table-fixed border-collapse text-sm">
          <thead>
            <tr
              className={cn(
                'border-foreground border-b',
                layout.header === 'band' && 'bg-brand border-b-0 text-background',
              )}
            >
              <th className="w-28 px-2 py-1.5 text-left font-semibold" />
              {plan.parts.map(part => (
                <th key={part} className="px-2 py-1.5 text-left font-semibold">
                  {partLabel(part)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(day => (
              <DayRow
                key={day.weekDay}
                day={day}
                parts={plan.parts}
                dayName={merged && day.weekDay === 6 ? weekendLabel() : weekdayHeading(day.weekDay, locale)}
                reading={reading}
                layout={layout}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-3 md:hidden">
        <PhoneDays days={plan.days} parts={plan.parts} locale={locale} reading={reading} />
      </div>
      {plan.changes.length > 0 && (
        <section className="border-foreground flex flex-col gap-2 border-t pt-3 text-sm">
          <h2 className="m-0 text-base font-semibold">
            {m.board_week_changes_title({ date: dates.startsOn(plan.horizonEnd) })}
          </h2>
          {plan.changes.map(change => (
            <p key={changeText(change, dates)} className="m-0">
              {changeText(change, dates)}
            </p>
          ))}
        </section>
      )}
      <div className="flex flex-col gap-2 text-sm">
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {legendLines().map(line => (
            <li key={line.format} className="flex items-start">
              <FormatMark format={line.format} />
              <span>{line.text}</span>
            </li>
          ))}
        </ul>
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

function DayRow({
  day,
  parts,
  dayName,
  reading,
  layout,
}: {
  day: WeekDay
  parts: WeekPart[]
  dayName: string
  reading: WeekReading
  layout: WeekLayout
}) {
  const untimed = day.untimed
  const timed = parts.some(part => (day.parts[part]?.length ?? 0) > 0)
  return (
    <>
      {untimed.length > 0 && (
        <tr className="border-border border-b">
          <th
            scope="row"
            className={cn(
              'px-2 py-2 text-left align-top font-bold',
              layout.dayColumn === 'band' && 'bg-brand text-background',
            )}
          >
            {dayName}
          </th>
          <td colSpan={parts.length} className="px-2 py-2 align-top">
            <WeekCellList entries={untimed} reading={reading} />
          </td>
        </tr>
      )}
      {(untimed.length === 0 || timed) && (
        <tr className="border-border border-b">
          <th
            scope="row"
            className={cn(
              'px-2 py-2 text-left align-top font-bold',
              layout.dayColumn === 'band' && 'bg-brand text-background',
            )}
          >
            {untimed.length > 0 ? null : dayName}
          </th>
          {parts.map(part => (
            <td
              key={part}
              className={cn(
                'px-2 py-2 align-top',
                layout.emptyCells === 'grey' && (day.parts[part]?.length ?? 0) === 0 && 'bg-subtle',
              )}
            >
              <WeekCellList entries={day.parts[part] ?? []} reading={reading} />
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
  reading,
}: {
  days: WeekDay[]
  parts: WeekPart[]
  locale: string
  reading: WeekReading
}) {
  return (
    <>
      {days
        .filter(day => !day.empty)
        .map(day => {
          const entries = [...day.untimed, ...parts.flatMap(part => day.parts[part] ?? [])]
          return (
            <section key={day.weekDay} className="border-border flex flex-col gap-2 border-b pb-3">
              <h2 className="m-0 text-base font-bold capitalize">{weekdayLabel(day.weekDay, locale)}</h2>
              <WeekCellList entries={entries} reading={reading} />
            </section>
          )
        })}
    </>
  )
}
