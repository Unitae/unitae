import { orientationsOf, type TableHolders, type TableOrientation } from '~/features/display-board/model/table-holders'
import * as m from '~/i18n/paraglide/messages'
import { cn } from '~/shared/utils/utils'

// The two column layouts of a « Tableau de rotation », as cards with a miniature of each. One column per group is
// offered only when the schedule's tasks are held by groups; otherwise its card is greyed, with the reason.

const ORIENTATION_TITLE: Record<TableOrientation, () => string> = {
  duties: m.board_table_orientation_duties,
  groups: m.board_table_orientation_groups,
}

const ORIENTATION_HINT: Record<TableOrientation, () => string> = {
  duties: m.board_table_orientation_duties_hint,
  groups: m.board_table_orientation_groups_hint,
}

const REASON: Record<TableHolders, () => string> = {
  groups: m.board_table_holders_groups,
  people: m.board_table_holders_people,
  text: m.board_table_holders_text,
  mixed: m.board_table_holders_mixed,
  none: m.board_table_holders_none,
}

/** The miniature's shape: a band for the head, then rows of bars, one bar per column: no words, so no language. */
const MINIATURE_COLUMNS: Record<TableOrientation, number> = { duties: 3, groups: 3 }

const BARS = ['first', 'second', 'third'] as const
const ROWS = ['row-one', 'row-two'] as const

function Miniature({ orientation }: { orientation: TableOrientation }) {
  const bars = BARS.slice(0, MINIATURE_COLUMNS[orientation])
  return (
    <div aria-hidden="true" className="flex flex-col gap-1">
      <div className="bg-primary flex h-3 gap-1 rounded-sm px-1 py-0.5">
        {bars.map(bar => (
          <span key={bar} className="bg-primary-foreground/80 h-full flex-1 rounded-sm" />
        ))}
      </div>
      {ROWS.map((row, index) => (
        <div key={row} className={cn('flex gap-1 px-1', index % 2 === 1 && 'bg-muted rounded-sm py-0.5')}>
          {bars.map(bar => (
            <span key={bar} className="bg-muted-foreground/40 h-2 flex-1 rounded-sm" />
          ))}
        </div>
      ))}
    </div>
  )
}

export function TableOrientationCards({
  effective,
  holders,
  onChange,
}: {
  /** The layout the table prints with the schedule's holders: a card that is not offered can never be the one it prints. */
  effective: TableOrientation
  holders: TableHolders
  onChange: (orientation: TableOrientation) => void
}) {
  const offered = orientationsOf(holders)
  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-3 sm:flex-row">
        <legend className="sr-only">{m.board_table_orientation_label()}</legend>
        {(['duties', 'groups'] as const).map(orientation => {
          const disabled = !offered.includes(orientation)
          const pressed = effective === orientation
          return (
            <button
              key={orientation}
              type="button"
              aria-pressed={pressed}
              disabled={disabled}
              onClick={() => onChange(orientation)}
              className={cn(
                'border-border bg-card flex w-full flex-col gap-2 rounded-md border p-3 text-left sm:w-72',
                pressed && 'border-primary ring-primary ring-1',
                disabled && 'cursor-not-allowed opacity-50',
              )}
            >
              <span className="text-sm font-semibold">{ORIENTATION_TITLE[orientation]()}</span>
              <Miniature orientation={orientation} />
              <span className="text-muted-foreground text-xs leading-snug">{ORIENTATION_HINT[orientation]()}</span>
              {disabled && <span className="text-muted-foreground text-xs font-medium">{REASON[holders]()}</span>}
            </button>
          )
        })}
      </fieldset>
    </div>
  )
}
