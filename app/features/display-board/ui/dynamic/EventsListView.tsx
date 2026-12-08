import { CalendarDays } from 'lucide-react'
import type { EventsListGroup, EventsListPlan } from '~/features/display-board/model/events-list-sheet'
import * as m from '~/i18n/paraglide/messages'
import { EmptyState } from '~/shared/ui/EmptyState'
import { cn } from '~/shared/utils/utils'

// The « Liste d’évènements » on the board screen: the plan the printed sheet draws (events-list-sheet), a section per
// kind with its events by date, then the text block. It reflows on a phone as it does on paper.

/** How many of a kind's events paper holds: those for everyone. */
const printed = (group: EventsListGroup) => group.entries.filter(entry => entry.restricted !== true).length

export function EventsListView({ plan }: { plan: EventsListPlan }) {
  if (plan.groups.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={m.board_events_list_empty_title()}
        description={m.board_events_list_empty_description()}
      />
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 p-4 md:p-6">
      {plan.groups.map(group => (
        <section
          key={group.kindId}
          className={cn('border-foreground flex flex-col gap-3 border-t pt-3', printed(group) === 0 && 'print:hidden')}
        >
          <h2 className="flex items-baseline justify-between gap-3 text-xl leading-tight font-bold">
            {group.name}
            <span className="text-muted-foreground text-base font-normal tabular-nums">
              {printed(group) === group.entries.length ? (
                group.entries.length
              ) : (
                <>
                  <span className="print:hidden">{group.entries.length}</span>
                  <span className="hidden print:inline">{printed(group)}</span>
                </>
              )}
            </span>
          </h2>
          <ul className="flex flex-col">
            {group.entries.map(entry => (
              <li
                key={entry.id}
                className={cn(
                  'border-border grid gap-x-6 gap-y-1 border-b py-3 last:border-b-0 sm:grid-cols-[13rem_1fr]',
                  entry.restricted && 'print:hidden',
                )}
              >
                <div className="text-muted-foreground text-sm tabular-nums">
                  {entry.when.map(line => (
                    <p key={line} className="m-0">
                      {line}
                    </p>
                  ))}
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  {entry.title && <p className="m-0 font-semibold">{entry.title}</p>}
                  {entry.fields.map(field => (
                    <p key={field.label} className={cn('m-0 text-sm', field.person && 'font-medium')}>
                      <span className="text-muted-foreground">{field.label} : </span>
                      {field.lines.map(line => (
                        <span key={line} className="block">
                          {line}
                        </span>
                      ))}
                    </p>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {plan.text.length > 0 && (
        <div className="flex flex-col gap-2 text-sm">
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
    </div>
  )
}
