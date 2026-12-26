import { Avatar, Tag } from '@unitae/ui'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { formatActivityMonth } from '~/features/publishers/model/activity-months'
import type { PastoralSignal } from '~/features/publishers/model/member-signals'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { cn } from '~/shared/utils/utils'

import { EmergencyLink } from './GroupMemberActions'
import type { GroupMemberRow } from './GroupMembersTable'

/** What a label beside the name may say. The last visit is a column of its own. */
type LabelSignal = Exclude<PastoralSignal, { kind: 'last-visit' }>

// What may prompt a visit. Quiet tags, all alike: the words say which is which. Beside the name they are cut short where
// there is no room, to keep the row's height; under it (`wrap`) they take the lines they need, since a touch screen has
// no tooltip.
function MemberLabels({
  signals,
  wrap = false,
  className,
}: {
  signals: LabelSignal[]
  wrap?: boolean
  className?: string
}) {
  const locale = getLocale()
  return (
    <div className={cn('flex min-w-0 gap-1', wrap && 'flex-wrap', className)}>
      {signals.map(signal => {
        const label = signalLabel(signal, locale)
        return (
          <span key={signal.kind} title={label} className="flex min-w-0">
            <Tag className={wrap ? 'whitespace-normal text-left' : 'block min-w-0 truncate leading-5'}>{label}</Tag>
          </span>
        )
      })}
    </div>
  )
}

function signalLabel(signal: LabelSignal, locale: string): string {
  switch (signal.kind) {
    case 'inactive':
      return m.groups_signal_inactive_since({ date: formatActivityMonth(signal.since, locale) })
    case 'new-arrival':
      return m.groups_signal_new_arrival()
    case 'baptism-anniversary':
      return m.groups_signal_baptism_anniversary()
    default: {
      // Every signal has a label: a new kind must get one here before it compiles.
      const unhandled: never = signal
      return unhandled
    }
  }
}

/**
 * A member's name in the group's table, with the emergency siren and the labels. In a narrow table the month dots, then
 * the labels, go under the name (the widths are described on GroupMembersTable).
 */
export function MemberNameCell({
  member,
  name,
  record,
  onOpenReport,
  onOpenEmergency,
  dots,
}: {
  member: GroupMemberRow
  name: string
  /** Where the name leads, for a reader who may open the record. */
  record: string | null
  /** Opens the month being reported, when the reader may. */
  onOpenReport: ((trigger: HTMLElement) => void) | null
  onOpenEmergency: (trigger: HTMLElement) => void
  dots: ReactNode
}) {
  const labels = member.signals.filter(signal => signal.kind !== 'last-visit')
  const labelled = labels.length > 0
  return (
    <span className="flex items-center gap-2.5">
      <Avatar name={name} />
      <span className={cn('flex min-w-0 flex-1 flex-col gap-1 @max-2xl:py-2', labelled && '@max-3xl:py-2')}>
        <span className="flex min-w-0 items-center">
          <MemberName name={name} record={record} onOpen={onOpenReport} />
          {member.emergencyGaps.length > 0 && (
            <EmergencyLink name={name} gaps={member.emergencyGaps} onOpen={onOpenEmergency} />
          )}
          {labelled && <MemberLabels signals={labels} className="ml-2 @max-3xl:hidden" />}
        </span>
        {dots && <div className="@2xl:hidden">{dots}</div>}
        {labelled && <MemberLabels signals={labels} wrap className="@3xl:hidden" />}
      </span>
    </span>
  )
}

// In a narrow table a long name wraps, so that it is read whole; wider up it is cut short, to keep the row's height.
const nameClass =
  'rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring @3xl:max-w-[calc(100%-2rem)] @3xl:shrink-0 @3xl:truncate @max-3xl:min-w-0 @max-3xl:break-words'

/**
 * The name leads to the publisher's record, on a phone too, for a reader who may open it. For the others (an overseer on
 * his own group) it opens the month being reported when they may, or reads as text.
 */
function MemberName({
  name,
  record,
  onOpen,
}: {
  name: string
  record: string | null
  onOpen: ((trigger: HTMLElement) => void) | null
}) {
  if (record) {
    return (
      <Link className={cn(nameClass, 'hover:underline')} title={name} to={record}>
        {name}
      </Link>
    )
  }
  if (onOpen) {
    return (
      <button
        type="button"
        onClick={event => onOpen(event.currentTarget)}
        className={cn(nameClass, 'text-left')}
        title={name}
      >
        {name}
      </button>
    )
  }
  return (
    <span className={nameClass} title={name}>
      {name}
    </span>
  )
}
