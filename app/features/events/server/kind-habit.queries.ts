import { type KindHabit, kindHabit } from '~/features/events/model/kind-habit'
import type { TransactionClient } from '~/shared/infra/db.server'

/** Each kind's habit on `today`, read from its repetitions (D58, D77): one for every kind asked, repeated or not. */
export async function kindHabits(
  db: TransactionClient,
  kindIds: number[],
  { congregationId, today }: { congregationId: number; today: string },
): Promise<Map<number, KindHabit>> {
  const rules =
    kindIds.length === 0
      ? []
      : await db.recurrenceRule.findMany({
          where: { eventKindId: { in: kindIds }, congregationId },
          orderBy: { id: 'asc' },
          select: {
            id: true,
            eventKindId: true,
            weekDay: true,
            startTime: true,
            endTime: true,
            validFrom: true,
            validUntil: true,
          },
        })
  return new Map(
    kindIds.map(id => [
      id,
      kindHabit(
        rules.filter(rule => rule.eventKindId === id),
        today,
      ),
    ]),
  )
}

/** Whether a kind comes back: some repetition of it is in force on `today`, or to come. */
export async function kindComesBack(
  db: TransactionClient,
  kindId: number,
  { congregationId, today }: { congregationId: number; today: string },
): Promise<boolean> {
  const rule = await db.recurrenceRule.findFirst({
    where: { eventKindId: kindId, congregationId, OR: [{ validUntil: null }, { validUntil: { gte: today } }] },
    select: { id: true },
  })
  return rule != null
}
