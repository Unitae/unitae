import { CalendarDays } from 'lucide-react'
import { Fragment } from 'react'
import { Link } from 'react-router'
import { textMatches } from '~/features/display-board/model/board-reader'
import type { TableCell, TablePlan, TableRow } from '~/features/display-board/model/table-sheet'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { EmptyState } from '~/shared/ui/EmptyState'
import { cn } from '~/shared/utils/utils'
import { BoardPersonName, DIMMED, HIT } from './BoardPersonName'
import { useBoardReading } from './board-reading'

// The « Tableau » on the board screen: the plan the printed sheet draws (table-sheet). A table from the md breakpoint, a
// list of two lines per week on a phone. The current week is highlighted here only; the reader's own name and group, and
// the search's hits, are marked here only; none of it prints. It fills the sheet's width, as the masthead does.

/** A cell's holder: a person as the board names them, a group or a text as its text, matched as text by the search. */
function CellHolder({ cell }: { cell: TableCell }) {
  const { query } = useBoardReading()
  if (cell.text == null) return <span className="text-muted-foreground">—</span>
  if (cell.person != null) return <BoardPersonName person={cell.person} memberId={cell.memberId ?? undefined} />
  const hit = textMatches(cell.text, query)
  return (
    <span className={cn(hit && HIT, query != null && !hit && DIMMED, cell.mine && 'text-primary font-semibold')}>
      {cell.text}
    </span>
  )
}

/** The row's markers, each on a line of its own, aligned with the lines above. */
function Marks({ row }: { row: TableRow }) {
  return row.markers.map(marker => (
    <span key={marker} className="block font-semibold">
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
          <p key={block.id} className="m-0 whitespace-pre-line">
            {block.text}
          </p>
        ),
      )}
    </div>
  )
}

/**
 * A phone row's lines: in the groups orientation, each held point reads « GROUPE · point » (a group without a point is
 * left out); in the duties orientation, each held duty reads its holder.
 */
function PhoneHolders({ row, plan }: { row: TableRow; plan: TablePlan }) {
  const held = row.cells.flatMap((cell, index) =>
    cell.text == null ? [] : [{ key: plan.columns[index]?.key ?? `cell-${index}`, cell, column: plan.columns[index] }],
  )
  if (held.length === 0) return <span className="text-muted-foreground">—</span>
  return (
    <>
      {held.map(({ key, cell, column }) => (
        <span key={key} className="block font-semibold">
          {plan.orientation === 'groups' && column != null ? (
            <>
              <span className="text-muted-foreground">{column.label} · </span>
              <span>{cell.text}</span>
            </>
          ) : (
            <CellHolder cell={cell} />
          )}
        </span>
      ))}
    </>
  )
}

function PhoneRow({ row, plan }: { row: TableRow; plan: TablePlan }) {
  return (
    <li
      className={cn('border-border flex min-h-11 flex-col gap-1 border-b py-3', row.current && 'bg-muted -mx-4 px-4')}
    >
      <p className="text-muted-foreground m-0 text-sm tabular-nums">{row.label}</p>
      <div>
        <PhoneHolders row={row} plan={plan} />
        <Marks row={row} />
      </div>
      <Notes row={row} />
    </li>
  )
}

function ManageAction() {
  const { canManage } = useBoardReading()
  if (!canManage) return null
  return (
    <Button asChild>
      <Link to="/board/documents">{m.sidebar_board_manage()}</Link>
    </Button>
  )
}

export function TableView({ plan }: { plan: TablePlan }) {
  if (plan.rows.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={m.board_table_empty_title()}
        description={m.board_table_empty_description()}
        action={<ManageAction />}
      />
    )
  }

  const current = plan.rows.filter(row => row.current)
  const upcoming = plan.rows.filter(row => !row.current)
  const rowHead = plan.rowLabel === 'day' ? m.board_table_row_head_day() : m.board_table_row_head_week()

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 pb-6 md:px-6">
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className="border-foreground border-b px-2 py-2 text-left font-semibold">{rowHead}</th>
              {plan.columns.map(column => (
                <th key={column.key} className="border-foreground border-b px-2 py-2 text-left font-semibold">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {plan.rows.map(row => {
              const markAt = row.cells.findIndex(cell => cell.text != null)
              return (
                <Fragment key={row.id}>
                  <tr className={cn(row.current && 'bg-muted')}>
                    <td className="border-border border-b px-2 py-3 align-top tabular-nums">
                      {row.label}
                      {row.current && (
                        <span className="text-primary mt-1 block text-xs font-semibold">{m.board_table_current()}</span>
                      )}
                    </td>
                    {row.cells.map((cell, index) => (
                      <td
                        key={plan.columns[index]?.key ?? index}
                        className="border-border border-b px-2 py-3 align-top"
                      >
                        <CellHolder cell={cell} />
                        {index === markAt && <Marks row={row} />}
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
                </Fragment>
              )
            })}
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
