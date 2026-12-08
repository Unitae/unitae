import { CalendarDays } from 'lucide-react'
import {
  compactLineOf,
  compactNamesHeadings,
  type EventsListGroup,
  type EventsListShape,
  groupRowsOf,
} from '~/features/display-board/model/events-list-shape'
import type { EventsListPlan } from '~/features/display-board/model/events-list-sheet'
import * as m from '~/i18n/paraglide/messages'
import { EmptyState } from '~/shared/ui/EmptyState'
import { cn } from '~/shared/utils/utils'

// The « Liste d’évènements » on the board screen: the sheet itself, a white page in both themes as it prints, with the
// app around it. It reads the same plan and the same shape and date block as the printed sheet, so the two agree. On a
// phone it is a readable list: the date block stacks above its values.

const ACCENT = { color: 'var(--board-accent)' }

function CompactGroup({ group, withHeadings }: { group: EventsListGroup; withHeadings: boolean }) {
  const hidden = group.rows.every(row => row.restricted)
  return (
    <section className={cn('mb-5 last:mb-0', hidden && 'print:hidden')}>
      <h2 className="mb-1 border-b border-black pb-0.5 text-base font-bold" style={ACCENT}>
        {group.heading}
      </h2>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-sm leading-snug">
        {group.rows.map(row => (
          <li key={row.id} className={cn(row.restricted && 'print:hidden')}>
            {compactLineOf(row, withHeadings)}
          </li>
        ))}
      </ul>
    </section>
  )
}

function HeadingGroup({ group, dateBlock }: { group: EventsListGroup; dateBlock: 'below' | 'left' }) {
  const hidden = group.rows.every(row => row.restricted)
  const sideBySide = dateBlock === 'left'
  return (
    <section className={cn('mb-7 flex flex-col gap-3 last:mb-0', hidden && 'print:hidden')}>
      {!sideBySide && (
        <h2 className="m-0 text-xl leading-tight font-bold" style={ACCENT}>
          {group.heading}
        </h2>
      )}
      {group.rows.map((row, index) => {
        // Shared values print once: under the dates, or beside the first date in a date block.
        const first = index === 0
        const lines = sideBySide
          ? first
            ? (group.sharedValues ?? row.values)
            : []
          : group.sharedValues
            ? []
            : row.values
        return (
          <div
            key={row.id}
            className={cn(
              'flex flex-col gap-1',
              sideBySide && 'sm:grid sm:grid-cols-[9.5rem_1fr] sm:gap-4',
              row.restricted && 'print:hidden',
            )}
          >
            <p className="m-0 font-bold tabular-nums">{row.date}</p>
            {sideBySide ? (
              <div className="flex flex-col gap-0.5">
                {first && (
                  <h2 className="m-0 text-xl leading-tight font-bold" style={ACCENT}>
                    {group.heading}
                  </h2>
                )}
                {lines.map(value => (
                  <p key={value} className="m-0 text-sm">
                    {value}
                  </p>
                ))}
              </div>
            ) : (
              lines.map(value => (
                <p key={value} className="m-0 text-sm">
                  {value}
                </p>
              ))
            )}
          </div>
        )
      })}
      {!sideBySide &&
        group.sharedValues?.map(value => (
          <p key={value} className="m-0 text-sm">
            {value}
          </p>
        ))}
    </section>
  )
}

export function EventsListView({
  plan,
  shape,
  dateBlock,
}: {
  plan: EventsListPlan
  shape: EventsListShape
  dateBlock: 'below' | 'left'
}) {
  if (plan.rows.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={m.board_events_list_empty_title()}
        description={m.board_events_list_empty_description()}
      />
    )
  }
  const groups = groupRowsOf(plan.rows, shape)
  const withHeadings = compactNamesHeadings(plan.rows)

  return (
    <article className="mx-auto w-full max-w-4xl bg-white p-5 text-black shadow-sm md:p-8" data-sheet="events-list">
      {groups.map(group =>
        shape === 'compact' ? (
          <CompactGroup key={group.key} group={group} withHeadings={withHeadings} />
        ) : (
          <HeadingGroup key={group.key} group={group} dateBlock={dateBlock} />
        ),
      )}
      {plan.text.length > 0 && (
        <div className="mt-6 flex flex-col gap-2 border-t border-black pt-3 text-sm">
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
      )}
    </article>
  )
}
