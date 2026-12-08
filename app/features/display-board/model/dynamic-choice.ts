// A choice a form makes from a list (an event type, a schedule): nothing is preselected, and a list of one is taken
// without asking, so the form only asks when there is a real choice to make.

/**
 * The option a form takes: the only one when the list holds exactly one, else the one the person chose, if it is
 * still in the list. Null when there is a real choice still to make.
 */
export function autoPicked<T extends { id: number }>(options: readonly T[], chosenId: number | null): T | null {
  if (options.length === 1) return options[0]
  return options.find(option => option.id === chosenId) ?? null
}
