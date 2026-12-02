import { Link } from 'react-router'
import type { RepetitionGroup } from '~/features/events/model/repetitions.type'
import { changeChip, repetitionWhen, validityNote } from '~/features/events/ui/repetition-labels'
import * as m from '~/i18n/paraglide/messages'
import { openRowOnClick } from '~/shared/ui/row-click'
import { cn } from '~/shared/utils/utils'

interface RepetitionListProps {
  groups: RepetitionGroup[]
  today: string
  /** The repetition open in the side panel. */
  selectedId: number | null
  /** The link that opens a repetition in the side panel, keeping the page's search and filters. */
  hrefOf: (id: number) => string
  /** Beside the docked panel: the name and when columns only. */
  compact: boolean
}

const rowClass = 'group relative cursor-pointer transition-colors duration-(--u-duration-fast) hover:bg-hover'

/**
 * Every repetition by kind (board TourB-Repetitions, D56): a heading per kind with its colour and count, then one row per
 * repetition with when it takes place, its name (the kind's when it names none), its change to come (« 10:00 à partir
 * du 9 déc. ») and, from a tablet's width and with no panel docked beside it, its coming events. A row's link is
 * stretched over it and opens the repetition in the side panel.
 */
export function RepetitionList({ groups, today, selectedId, hrefOf, compact }: RepetitionListProps) {
  return (
    <div className="border-border bg-card overflow-hidden rounded-lg border text-sm">
      {groups.map(group => (
        <section key={group.kind.id} aria-labelledby={`repetitions-kind-${group.kind.id}`}>
          <h2
            id={`repetitions-kind-${group.kind.id}`}
            className="border-border bg-subtle flex items-center gap-2 border-b px-3.5 py-2.5 font-medium"
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: group.kind.color }}
            />
            {group.kind.name}
            <span className="text-faint font-normal">· {group.rows.length}</span>
          </h2>
          <ul>
            {group.rows.map(row => {
              const chip = changeChip(row, today)
              const note = validityNote(row, today)
              const selected = row.id === selectedId
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the row's link takes the keyboard; a click anywhere follows it
                <li
                  key={row.id}
                  onClick={openRowOnClick}
                  className={cn(
                    rowClass,
                    'border-border flex min-h-11 items-center gap-3.5 border-b px-3.5 py-1 last:border-b-0',
                    selected && 'bg-selected',
                    row.ended && 'text-muted-foreground',
                  )}
                >
                  <span className="hidden w-36 shrink-0 tabular-nums sm:block">{repetitionWhen(row, group.kind)}</span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    {/* On a phone, when it takes place leads, the name under it. */}
                    <span className="tabular-nums sm:hidden">{repetitionWhen(row, group.kind)}</span>
                    <Link
                      to={hrefOf(row.id)}
                      aria-current={selected ? 'true' : undefined}
                      data-row-primary
                      className="focus-visible:ring-ring truncate rounded-sm outline-none focus-visible:ring-2"
                    >
                      {row.name ?? group.kind.name}
                    </Link>
                    {(chip != null || note != null) && (
                      <span className="text-faint flex flex-wrap items-center gap-1.5 text-xs">
                        {note}
                        {chip != null && (
                          <span className="bg-brand-soft text-brand-text inline-flex h-5 items-center rounded-sm px-1.5 font-medium">
                            {chip}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  {!compact && (
                    <span className="text-faint hidden w-28 shrink-0 text-right text-xs tabular-nums sm:block">
                      {m.repetitions_upcoming({ count: row.upcomingEvents })}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
