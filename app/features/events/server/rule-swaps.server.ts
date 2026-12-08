import type { Prisma } from '~/database/generated/client'
import { absenceWindow } from '~/features/events/model/absence'
import { absenceSwap, isRotation, type RuleEntry } from '~/features/events/model/rule-rotation'
import {
  type RuleAnswer,
  type RuleHolder,
  readRuleAnswers,
  readRuleAssignees,
  storedRuleAnswers,
  storedRuleAssignees,
} from '~/features/events/model/rule-values'
import type { TransactionClient } from '~/shared/infra/db.server'

/**
 * Decides, as the job creates the events of `days`, the turn swaps of its rotating values whose person is absent that
 * day (rule-rotation.ts, absenceSwap), and stores them on the repetition so they survive any later run. Days are taken in
 * order, so a swap made for one day is seen by the next. Nothing is written when no swap is made. The events themselves
 * are left to the job: it reads the stored swaps when it gives them their values.
 */
export async function decideRotationSwaps(
  db: TransactionClient,
  ruleId: number,
  days: string[],
  { congregationId, timeZone }: { congregationId: number; timeZone: string },
): Promise<void> {
  if (days.length === 0) return
  const rule = await db.recurrenceRule.findFirst({
    where: { id: ruleId, congregationId },
    select: { assignees: true, fieldValues: true },
  })
  if (rule == null) return
  const assignees = readRuleAssignees(rule.assignees)
  const answers = readRuleAnswers(rule.fieldValues)
  if (![...Object.values(assignees), ...Object.values(answers)].some(entry => isRotation(entry))) return
  const people = personIdsOf(assignees, answers)
  if (people.length === 0) return
  let changedDuties = false
  let changedAnswers = false
  for (const day of [...days].sort()) {
    const absent = await absentOn(db, people, day, { congregationId, timeZone })
    if (absent.size === 0) continue
    changedDuties = swapDuties(assignees, day, absent) || changedDuties
    changedAnswers = swapAnswers(answers, day, absent) || changedAnswers
  }
  if (changedDuties) {
    await db.recurrenceRule.update({
      where: { id_congregationId: { id: ruleId, congregationId } },
      data: { assignees: storedRuleAssignees(assignees) as Prisma.InputJsonObject },
    })
  }
  if (changedAnswers) {
    await db.recurrenceRule.update({
      where: { id_congregationId: { id: ruleId, congregationId } },
      data: { fieldValues: storedRuleAnswers(answers) as Prisma.InputJsonObject },
    })
  }
}

/** Swaps each rotating duty whose holder is away on `day`; true when one changed. */
function swapDuties(assignees: Record<number, RuleEntry<RuleHolder>>, day: string, absent: Set<number>): boolean {
  let changed = false
  for (const [key, entry] of Object.entries(assignees)) {
    if (!isRotation(entry)) continue
    const next = absenceSwap(
      entry,
      day,
      turn => turn.kind === 'person' && absent.has(turn.id),
      turn => turn.kind === 'person',
    )
    if (next == null) continue
    assignees[Number(key)] = next
    changed = true
  }
  return changed
}

/** Swaps each rotating answer whose person is away on `day`; true when one changed. */
function swapAnswers(answers: Record<number, RuleEntry<RuleAnswer>>, day: string, absent: Set<number>): boolean {
  let changed = false
  for (const [key, entry] of Object.entries(answers)) {
    if (!isRotation(entry)) continue
    const next = absenceSwap(
      entry,
      day,
      turn => turn.memberId != null && absent.has(turn.memberId),
      turn => turn.memberId != null,
    )
    if (next == null) continue
    answers[Number(key)] = next
    changed = true
  }
  return changed
}

/** Every member a rotating value may name, person turns of duties and answers alike. */
function personIdsOf(
  assignees: Record<number, RuleEntry<RuleHolder>>,
  answers: Record<number, RuleEntry<RuleAnswer>>,
): number[] {
  const duties = Object.values(assignees).flatMap(turnsOf)
  const people = Object.values(answers).flatMap(entry => turnsOf(entry).map(turn => turn?.memberId ?? null))
  const ids = new Set<number>([
    ...duties.flatMap(turn => (turn?.kind === 'person' ? [turn.id] : [])),
    ...people.flatMap(id => (id == null ? [] : [id])),
  ])
  return [...ids]
}

/** An entry's turns, or the one value as the only turn. */
function turnsOf<T>(entry: RuleEntry<T>): (T | null)[] {
  return isRotation(entry) ? entry.turns : [entry]
}

/** The people of `people` with an absence covering `day`, in the congregation. */
async function absentOn(
  db: TransactionClient,
  people: number[],
  day: string,
  { congregationId, timeZone }: { congregationId: number; timeZone: string },
): Promise<Set<number>> {
  const window = absenceWindow({ first: day, last: day }, timeZone)
  const absences = await db.absence.findMany({
    where: {
      congregationId,
      memberId: { in: people },
      startDate: { lte: window.endDate },
      endDate: { gte: window.startDate },
    },
    select: { memberId: true },
  })
  return new Set(absences.flatMap(absence => (absence.memberId == null ? [] : [absence.memberId])))
}
