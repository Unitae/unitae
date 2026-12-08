import type { WeekAudience, WeekField, WeekFormat, WeekRule } from '~/features/display-board/model/week-agenda'
import type { WeekHolder } from '~/features/display-board/model/week-agenda-names'
import type { RuleHolder } from '~/features/events'

// The reading of one repetition row, as the « Agenda hebdomadaire » document reads it: its format, its displayed answers
// with their lines, its duties with their holders and its audience. Pure: the queries of the document are in the server.

export const HOURS = /^([01]\d|2[0-3]):[0-5]\d$/

/** The format a Prisma enum value stands for, in the agenda's words. */
export const FORMATS: Record<string, WeekFormat> = { OnSite: 'on-site', Hybrid: 'hybrid', Remote: 'remote' }
export function weekFormatOf(value: string | null | undefined): WeekFormat | null {
  return value == null ? null : (FORMATS[value] ?? null)
}

export interface FieldDef {
  id: number
  type: string
}

export type Answer = { value: string; memberId: number | null }

/** A stored answer as its lines, as the list writes them: a person by name, anything else one line per line. */
export function linesOf(field: FieldDef, answer: Answer | undefined, names: Map<number, string>) {
  if (answer == null) return []
  if (field.type === 'person') {
    const name = answer.memberId == null ? undefined : names.get(answer.memberId)
    return name == null ? [] : [name]
  }
  return answer.value
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
}

/** The displayed answers with their lines, in the kind's order; an answer with no line is left out. */
export function fieldsOf(fields: FieldDef[], answers: Map<number, Answer>, names: Map<number, string>): WeekField[] {
  return fields.flatMap(field => {
    const lines = linesOf(field, answers.get(field.id), names)
    return lines.length > 0 ? [{ id: field.id, lines }] : []
  })
}

export interface HolderSources {
  members: Map<
    number,
    { id: number; firstname: string | null; lastname: string | null; anonymizedAt: Date | null; leftAt: Date | null }
  >
  groups: Map<number, string>
}

/** A duty's holder as the document reads it; null for an open duty, or a person who has left. */
export function holderOf(holder: RuleHolder | undefined, sources: HolderSources): WeekHolder | null {
  if (holder == null) return null
  if (holder.kind === 'text') return { kind: 'text', text: holder.text }
  if (holder.kind === 'group') {
    const name = sources.groups.get(holder.id)
    return name == null ? null : { kind: 'group', name }
  }
  const member = sources.members.get(holder.id)
  if (member == null || member.leftAt != null) return null
  return {
    kind: 'person',
    person: {
      id: member.id,
      firstname: member.firstname,
      lastname: member.lastname,
      anonymizedAt: member.anonymizedAt,
    },
  }
}

export interface RuleContext {
  timed: boolean
  slots: { id: number; name: string }[]
  assignees: Record<number, RuleHolder>
  fields: FieldDef[]
  answers: Map<number, Answer>
  names: Map<number, string>
  sources: HolderSources
}

export type RuleRow = {
  id: number
  weekDay: number
  startTime: string
  endTime: string
  name: string | null
  format: string | null
  validFrom: string
  validUntil: string | null
  generatedUntil: string | null
  restricted: boolean
  audience: { groupId: number | null; group: { name: string } | null }[]
}

/** One repetition as the document reads it, or null for a row the document cannot show (a bad weekday or time). */
export function ruleOf(row: RuleRow, context: RuleContext): WeekRule | null {
  if (!Number.isInteger(row.weekDay) || row.weekDay < 0 || row.weekDay > 6) return null
  if (context.timed && !(HOURS.test(row.startTime) && HOURS.test(row.endTime))) return null
  const groupList = row.audience.flatMap(a =>
    a.groupId != null && a.group != null ? [{ id: a.groupId, name: a.group.name }] : [],
  )
  const audience: WeekAudience = !row.restricted
    ? { kind: 'everyone' }
    : groupList.length > 0
      ? { kind: 'groups', groups: groupList }
      : { kind: 'other' }
  return {
    id: row.id,
    weekDay: row.weekDay,
    startTime: context.timed ? row.startTime : null,
    name: row.name,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    generatedUntil: row.generatedUntil,
    format: weekFormatOf(row.format),
    fields: fieldsOf(context.fields, context.answers, context.names),
    tasks: context.slots.map(slot => ({
      label: slot.name,
      holder: holderOf(context.assignees[slot.id], context.sources),
    })),
    audience,
  }
}
