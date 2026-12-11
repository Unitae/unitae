import type { Event, Item } from '~/database/generated/client'
import { partReaderLabel, partSpeakerLabel } from '~/features/events/model/part-labels'
import { PartPresetKey } from '~/features/events/model/part-preset.type'
import { partPresetReaderLabel, partPresetSpeakerLabel } from '~/features/events/model/part-preset-defaults'
import * as m from '~/i18n/paraglide/messages'
import { formatGroupName } from '~/shared/utils/format-group-name'
import { formatPersonName } from '~/shared/utils/format-person-name'

// How the calendar feed writes an assignment: its title, and notes written to the person.

export type Person = { firstname: string | null; lastname: string | null; anonymizedAt: Date | null }

export type PartWithEvent = Pick<
  Item,
  | 'id'
  | 'name'
  | 'section'
  | 'topic'
  | 'note'
  | 'durationMin'
  | 'assigneeId'
  | 'assistantId'
  | 'speakerLabel'
  | 'readerLabel'
  | 'updatedAt'
> & {
  event: Event
  /** Its kind, which names its slots when it has one. */
  preset: { key: string; speakerLabel: string | null; readerLabel: string | null } | null
  assignee: Person | null
  assistant: Person | null
  externalSpeaker: { name: string } | null
  /** The room that holds the person, when the part runs in several. */
  room: string | null
}
/** `group`: the reader's, when the duty is the group's. */
export type ServicePartWithEvent = Pick<Item, 'id' | 'name' | 'note' | 'updatedAt'> & {
  event: Event
  group: string | null
}

/** An assignment as a calendar shows it. */
export type CalendarText = { summary: string; description: string }

// A title's words, the most telling first: a calendar on a phone cuts it short. One rule for every kind of event, since
// nothing tells a meeting from a cleaning week. A part: the slot the person holds, as the part names it, then what it is
// (its subject, otherwise its name); the day says which meeting. A duty: its name, then the event; the event alone when
// the reader's group holds it.
function title(words: (string | null | undefined)[]): string {
  return words
    .map(word => word?.trim())
    .filter(Boolean)
    .filter((word, index, all) => all.indexOf(word) === index)
    .join(' · ')
}

/**
 * What the part calls the slot the person holds: its kind's name when it has a kind (even blank, as everywhere a part is
 * read), its own otherwise, the default when neither names it. None for a prayer: its « Frère » is no role.
 */
function slotName(part: PartWithEvent, isAssistant: boolean): string | null {
  if (isAssistant) {
    return partReaderLabel({
      speakerLabel: null,
      readerLabel: part.preset ? partPresetReaderLabel(part.preset) : part.readerLabel,
    })
  }
  if (part.preset?.key === PartPresetKey.Prayer) return null
  return partSpeakerLabel({
    speakerLabel: part.preset ? partPresetSpeakerLabel(part.preset) : part.speakerLabel,
    readerLabel: null,
  })
}

/** Who else holds the part, and what the part calls their slot: none when the person holds it alone. */
function partnerLine(part: PartWithEvent, isAssistant: boolean): string | null {
  const name = isAssistant ? personName(part.assignee) || part.externalSpeaker?.name.trim() : personName(part.assistant)
  if (!name) return null
  return m.calendar_feed_with({
    name,
    role: slotName(part, !isAssistant) ?? partSpeakerLabel({ speakerLabel: null, readerLabel: null }),
  })
}

function personName(person: Person | null): string {
  if (person == null) return ''
  return person.anonymizedAt != null ? m.board_read_status_anonymized_user() : formatPersonName(person, '')
}

/** The notes: what the person needs first, a warm word and the programme last. */
function notes(lines: (string | null)[], closing: string, link: string | null): string {
  const body = lines.filter(Boolean).join('\n')
  const tail = [closing, link == null ? null : m.calendar_feed_programme_link({ url: link })].filter(Boolean).join('\n')
  return body ? `${body}\n\n${tail}` : tail
}

/** A part as the person holds it (`isAssistant`: the second slot), `link` its programme. */
export function partText(part: PartWithEvent, isAssistant: boolean, link: string | null): CalendarText {
  const partner = partnerLine(part, isAssistant)
  const minutes = part.durationMin
  const facts = [
    partner,
    minutes == null ? null : partner ? m.calendar_feed_length_then({ minutes }) : m.calendar_feed_length({ minutes }),
    part.room == null ? null : m.calendar_feed_room({ room: part.room }),
  ]
    .filter(Boolean)
    .join(' ')

  return {
    summary: title([slotName(part, isAssistant), part.topic.trim() || part.name.trim() || part.event.name]),
    description: notes(
      [
        [part.event.name, part.section].filter(Boolean).join(' — '),
        facts,
        part.note ? m.calendar_feed_part_note({ note: part.note }) : null,
      ],
      m.calendar_feed_closing_part(),
      link,
    ),
  }
}

/**
 * A duty, `link` its programme. One the reader's group holds is the group's event: the event alone in the title, the
 * duty's name (a place, « Groupe chargé ») with the group in the notes.
 */
export function dutyText(duty: ServicePartWithEvent, link: string | null): CalendarText {
  const group = duty.group == null ? null : formatGroupName(duty.group)
  const name = duty.name.trim()
  const groupLine =
    group == null
      ? null
      : name
        ? m.calendar_feed_group_duty({ group, duty: name })
        : m.calendar_feed_group_event({ group })

  return {
    summary: group == null ? title([duty.name, duty.event.name]) : title([duty.event.name]),
    description: notes(
      [groupLine, duty.note ? m.calendar_feed_part_note({ note: duty.note }) : null],
      group == null ? m.calendar_feed_closing_duty() : m.calendar_feed_closing_group(),
      link,
    ),
  }
}
