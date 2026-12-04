import { StatusIcon } from '@unitae/ui'

import type { ScheduleChip, ScheduleHolder } from '~/features/events/model/programme-list.type'
import { type ChipState, chipStatus } from '~/features/events/model/schedule-chip'
import * as m from '~/i18n/paraglide/messages'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'

import { scheduleTitle } from './ScheduleHeading'

function holderName(holder: ScheduleHolder): string {
  if ('person' in holder) return formatPersonName(holder.person)
  // A group's name already says it is one (« GROUPE SUD »), in capitals as everywhere on screen.
  if ('group' in holder) return formatGroupName(holder.group)
  return holder.text
}

function stateText(chip: ScheduleChip, state: ChipState): string {
  const counted = { filled: String(chip.filled), total: String(chip.total) }
  switch (state) {
    case 'absent':
      return m.programs_chip_absent({ count: chip.absent })
    case 'holder':
      return chip.holder == null ? m.programs_chip_published() : holderName(chip.holder)
    case 'published':
      return m.programs_chip_published()
    case 'published-count':
      return m.programs_chip_published_count(counted)
    case 'empty':
      return m.programs_chip_empty()
    case 'open':
      return m.programs_chip_open()
    case 'count':
      return m.programs_chip_count(counted)
    case 'to-publish':
      return m.programs_chip_to_publish()
  }
}

/** A schedule on the events list: its state as a shape, its name and what is left (« Programme · 5 sur 7 »). */
export function ScheduleChipView({ chip }: { chip: ScheduleChip }) {
  const { tone, state } = chipStatus(chip)
  return (
    <span className="inline-flex h-6 max-w-full items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-2 text-xs">
      <StatusIcon tone={tone} className="size-2.5 shrink-0" />
      <span className="truncate">
        {scheduleTitle(chip)}
        <span className="text-muted-foreground"> · {stateText(chip, state)}</span>
      </span>
    </span>
  )
}
