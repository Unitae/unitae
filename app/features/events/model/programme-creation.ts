import type { Audience } from '~/features/events/model/audience'
import type { KindField } from '~/features/events/model/kind-field.type'
import type { KindHabit } from '~/features/events/model/kind-habit'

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
  /** When it usually takes place, as its repetitions say (D77). */
  habit: KindHabit
  /** A type made of whole days, and how many (D14): no hours. */
  wholeDays: boolean
  durationDays: number
  /**
   * The schedules every new meeting of it arrives with: the ones its kind suggests that bring items (none is created
   * empty), in its order. No checkbox: creating a meeting creates them all (the user's choice).
   */
  schedules: CreationSchedule[]
  /** Its questions (D15, D60), asked of a meeting created on its own. */
  fields: KindField[]
  /** Who its new events are for (D81): its default; none for a kind counted for the averages (D80). */
  audience: Audience | null
}
