import type { KindField } from '~/features/events/model/kind-field.type'

/** A schedule a meeting of the template arrives with: its name (null reads as its kind), its kind, its items. */
export interface CreationSchedule {
  name: string | null
  kind: string
  items: number
}

/** A template programmes can be created from, as the creation page shows it. */
export interface CreationTemplate {
  id: number
  name: string
  color: string
  /** 0 = Sunday; null for a template without a day of its own, such as the Memorial. */
  weekDay: number | null
  startTime: string
  endTime: string
  /** A type made of whole days, and how many (D14): no hours. */
  wholeDays: boolean
  durationDays: number
  parts: number
  services: number
  /**
   * The schedules every new meeting of it arrives with: the ones its kind suggests that bring items (none is created
   * empty), in its order. No checkbox: creating a meeting creates them all (the user's choice).
   */
  schedules: CreationSchedule[]
  /** Its questions (D15, D60), asked of a meeting created on its own. */
  fields: KindField[]
}
