// Who holds the tasks of a schedule, as the « Tableau de rotation » reads it. A task is held by a group, by a person
// (a member in one of its roles) or by free text; a schedule is held by groups only, by people only, by text only, or
// by a mix. Only a schedule held by groups can print one column per group: every other one prints one column per task.

export const TABLE_HOLDERS = ['groups', 'people', 'text', 'mixed', 'none'] as const
export type TableHolders = (typeof TABLE_HOLDERS)[number]

export const TABLE_ORIENTATIONS = ['duties', 'groups'] as const
export type TableOrientation = (typeof TABLE_ORIENTATIONS)[number]

/** What one task may be held by, as its template says: a group, free text, or a person (in one of its roles). */
export interface TaskKinds {
  group: boolean
  text: boolean
  person: boolean
}

/** A task of a schedule template as the template states it: its flags and how many roles may hold it. */
export interface TemplateTask {
  allowsGroup: boolean
  allowsText: boolean
  allowedRoles: number
}

/** The kinds a task may be held by. A task with no flag and no role is held by a person, as a duty always was. */
export function taskKinds(task: TemplateTask): TaskKinds {
  const person = task.allowedRoles > 0 || (!task.allowsGroup && !task.allowsText)
  return { group: task.allowsGroup, text: task.allowsText, person }
}

/**
 * The holders of a schedule: `groups` when every task may be held by a group and by no person (a task that may also be
 * free text is still a group's), `people` when every task is a person's alone, `text` when every task is free text
 * alone, `mixed` otherwise. `none` for a schedule with no task.
 */
export function tableHolders(tasks: TaskKinds[]): TableHolders {
  if (tasks.length === 0) return 'none'
  if (tasks.every(task => task.group && !task.person)) return 'groups'
  if (tasks.every(task => task.person && !task.group)) return 'people'
  if (tasks.every(task => task.text && !task.group && !task.person)) return 'text'
  return 'mixed'
}

/** The schedule's holders, from its template's tasks. */
export function tableHoldersOf(tasks: TemplateTask[]): TableHolders {
  return tableHolders(tasks.map(taskKinds))
}

/** The column layouts a schedule offers: one column per group only when its holders are groups. */
export function orientationsOf(holders: TableHolders): readonly TableOrientation[] {
  return holders === 'groups' ? TABLE_ORIENTATIONS : ['duties']
}

/** The layout a table prints: the stored one when the schedule offers it, one column per task otherwise. */
export function effectiveOrientation(stored: TableOrientation, holders: TableHolders): TableOrientation {
  return orientationsOf(holders).includes(stored) ? stored : 'duties'
}
