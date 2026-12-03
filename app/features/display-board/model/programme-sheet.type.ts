// What the printable programme reads from an event — nothing more, so the board can feed it from
// its own query.

import type { DutyHolder } from '~/features/events'
import type { ExternalSpeakerLabelSource } from '~/shared/utils/external-speaker-label'

export interface ProgrammeSheetMember {
  firstname: string | null
  lastname: string | null
  // Required: it is what keeps an anonymized member's placeholder name off the sheet, so a query
  // that forgets to select it must fail to compile rather than print that name.
  anonymizedAt: Date | null
}

export interface ProgrammeSheetPart {
  id: number
  name: string
  section: string
  track: string
  order: number
  topic: string
  durationMin: number | null
  assignee: ProgrammeSheetMember | null
  assistant: ProgrammeSheetMember | null
  externalSpeaker: ExternalSpeakerLabelSource | null
}

export interface ProgrammeSheetEvent {
  name: string
  startDate: Date
  templateId: number | null
  template?: { name: string } | null
  eventParts: ProgrammeSheetPart[]
  // Absent when the query left services out; the sheet then prints none. The assignee is
  // optional for the same reason — a query that includes services conditionally types it so —
  // and a missing one prints as unassigned, never as an error.
  // `holder`: the group or the text it is given to, instead of a person (D13).
  eventServiceParts?: {
    name: string
    assignee?: ProgrammeSheetMember | null
    holder?: DutyHolder
    scheduleId?: number | null
  }[]
}

/** A duties schedule as a programme document titles its services: its name, its template's (null: « Services »). */
export interface ServiceSchedule {
  title: string | null
  order: number
}

export interface ProgrammeSheetTemplateOptions {
  parts: boolean
  services: boolean
  /** The document chose among the type's schedules (6c, or older duties templates): a lone group of services says its name. */
  narrowed?: boolean
  /** The document chose its schedules (6c): a meeting shows parts only when it holds some of the chosen ones. */
  chosen?: boolean
}
