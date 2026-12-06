import { CalendarDays } from 'lucide-react'
import React from 'react'
import type { TablePlan, TableRow } from '~/features/display-board/model/table-sheet'
import * as m from '~/i18n/paraglide/messages'
import { EmptyState } from '~/shared/ui/EmptyState'
import { cn } from '~/shared/utils/utils'

// The « Tableau » on the board screen: the plan the printed sheet draws (table-sheet). A table from the md breakpoint, a
// list of two lines per week on a phone (week, then holder). The current week is highlighted here only; the reader's own
// group or name is marked here only; neither prints.

function Marks({ row }: { row: TableRow }) {
  if (row.markers.length === 0) return null
  return row.markers.map(marker => (
    <span key={marker} className="ml-2 font-semibold whitespace-nowrap">
      {marker}
    </span>
  ))
}

function Notes({ row }: { row: TableRow }) {
  return row.notes.map(note => (
    <p key={note} className="text-muted-foreground m-0 text-sm">
      {note}
    </p>
  ))
}

function TextBlock({ plan }: { plan: TablePlan }) {
  if (plan.text.length === 0) return null
  return (
    <div className="border-foreground flex flex-col gap-2 border-t pt-3 text-sm">
      {plan.text.map(block =>
        block.kind === 'list' ? (
          <ul key={block.id} className="m-0 list-disc pl-5">
            {block.items.map(item => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : (
          <p key={block.id} className="m-0">
            {block.text}
          </p>
        ),
      )}
    </div>
  )
}

function Holders({ row, plan }: { row: TableRow; plan: TablePlan }) {
  const held = row.cells.flatMap((cell, index) =>
    cell.text == null ? [] : [{ key: plan.columns[index]?.key ?? `cell-${index}`, cell }],
  )
  if (held.length === 0) return <span className="text-muted-foreground">—</span>
  return held.map(({ key, cell }) => (
    <span key={key} className={cn('block', cell.mine && 'text-primary font-semibold')}>
      {cell.text}
    </span>
  ))
}

function PhoneRow({ row, plan }: { row: TableRow; plan: TablePlan }) {
  return (
    <li
      className={cn('border-border flex min-h-11 flex-col gap-1 border-b py-3', row.current && 'bg-muted -mx-4 px-4')}
    >
      <p className="text-muted-foreground m-0 text-sm tabular-nums">{row.label}</p>
      <p className="m-0 font-semibold">
        <Holders row={row} plan={plan} />
        <Marks row={row} />
      </p>
      <Notes row={row} />
    </li>
  )
}

export function TableView({ plan }: { plan: TablePlan }) {
  if (plan.rows.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={m.board_table_empty_title()}
        description={m.board_table_empty_description()}
      />
    )
  }

  const current = plan.rows.filter(row => row.current)
  const upcoming = plan.rows.filter(row => !row.current)

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-6">
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className="border-foreground border-b px-2 py-2 text-left font-semibold">
                {m.board_table_row_head()}
              </th>
              {plan.columns.map(column => (
                <th key={column.key} className="border-foreground border-b px-2 py-2 text-left font-semibold">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {plan.rows.map(row => (
              <React.Fragment key={row.id}>
                <tr className={cn(row.current && 'bg-muted')}>
                  <td className="border-border border-b px-2 py-3 align-top tabular-nums">
                    {row.label}
                    {row.current && (
                      <span className="text-primary ml-2 text-xs font-semibold">{m.board_table_current()}</span>
                    )}
                  </td>
                  {row.cells.map((cell, index) => (
                    <td
                      key={plan.columns[index]?.key ?? index}
                      className={cn(
                        'border-border border-b px-2 py-3 align-top',
                        cell.mine && 'text-primary font-semibold',
                      )}
                    >
                      {cell.text ?? <span className="text-muted-foreground">—</span>}
                      {cell.text != null && index === row.cells.findIndex(c => c.text != null) && <Marks row={row} />}
                    </td>
                  ))}
                </tr>
                {row.notes.length > 0 && (
                  <tr>
                    <td colSpan={plan.columns.length + 1} className="border-border border-b px-2 pt-0 pb-3">
                      <Notes row={row} />
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-4 md:hidden">
        {current.length > 0 && (
          <section>
            <h2 className="text-primary m-0 text-sm font-semibold">{m.board_table_current()}</h2>
            <ul className="m-0 list-none p-0">
              {current.map(row => (
                <PhoneRow key={row.id} row={row} plan={plan} />
              ))}
            </ul>
          </section>
        )}
        {upcoming.length > 0 && (
          <section>
            <h2 className="text-primary m-0 text-sm font-semibold">{m.board_table_upcoming()}</h2>
            <ul className="m-0 list-none p-0">
              {upcoming.map(row => (
                <PhoneRow key={row.id} row={row} plan={plan} />
              ))}
            </ul>
          </section>
        )}
      </div>

      <TextBlock plan={plan} />
    </div>
  )
}
