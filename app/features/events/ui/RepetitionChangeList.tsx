import { Panel } from '@unitae/ui'
import type { ChangeRow } from '~/features/events/ui/repetition-change-labels'
import * as m from '~/i18n/paraglide/messages'
import { Checkbox } from '~/shared/ui/checkbox'
import { Label } from '~/shared/ui/label'
import { cn } from '~/shared/utils/utils'

interface RepetitionChangeListProps {
  rows: ChangeRow[]
  /** The prepared events the box would take along, and whether they would move or only take the new values. */
  prepared: { count: number; moves: boolean }
  movePrepared: boolean
  onMovePreparedChange: (checked: boolean) => void
}

/**
 * « Prochains évènements » beside the repetition form (board TourB-Repetition, D57): what the change does to each coming
 * event, and whether the prepared ones follow.
 */
export function RepetitionChangeList({
  rows,
  prepared,
  movePrepared,
  onMovePreparedChange,
}: RepetitionChangeListProps) {
  return (
    <aside className="flex flex-col gap-3 xl:w-[360px] xl:shrink-0">
      <Panel title={m.repetitions_change_list()}>
        {rows.length === 0 ? (
          <p className="m-0 px-4 py-3 text-muted-foreground text-sm">{m.repetitions_change_none()}</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {rows.map(row => (
              <li
                key={row.key}
                className="flex min-h-10 items-center gap-3 border-border border-b px-4 py-1.5 text-sm last:border-b-0"
              >
                <span className="w-24 shrink-0 tabular-nums">{row.when}</span>
                <span
                  className={cn('min-w-0 flex-1 text-xs', row.follows ? 'text-foreground' : 'text-muted-foreground')}
                >
                  {row.what}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {prepared.count > 0 && (
        <div className="flex items-start gap-2.5">
          <Checkbox
            id="repetition-move-prepared"
            name="movePrepared"
            checked={movePrepared}
            onCheckedChange={checked => onMovePreparedChange(checked === true)}
            className="mt-0.5"
          />
          <div className="flex flex-col gap-0.5">
            <Label htmlFor="repetition-move-prepared" className="font-normal">
              {prepared.moves
                ? m.repetitions_change_move_prepared({ count: prepared.count })
                : m.repetitions_change_apply_prepared({ count: prepared.count })}
            </Label>
            {prepared.moves && <p className="m-0 text-faint text-xs">{m.repetitions_change_prepared_hint()}</p>}
          </div>
        </div>
      )}
      <p className="m-0 text-faint text-xs leading-normal">{m.repetitions_change_footnote()}</p>
    </aside>
  )
}
