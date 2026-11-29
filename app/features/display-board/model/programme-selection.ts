import {
  type ProgrammeScheduleSelection,
  readStoredProgrammeConfig,
} from '~/features/display-board/schemas/dynamic-config.schema'

// A programme document's choice of schedules in its form (6c, user 2026-11-29): per event type, whether it shows the
// type, and which of the schedules offered it ticks. What the form opens with, and what it saves.

/** A schedule the form offers to choose for a type: by template, or made by hand, by name. */
export type ScheduleChoice = {
  /** `t<template id>` or `n<name>`: one key for the form's state, both sorts alike. */
  key: string
  /** Its title: the template's name (null: unnamed, read by its sort), or the name a meeting gave it by hand. */
  title: string | null
  sort: 'programme' | 'duty'
  /** The type suggests its template: ticked by default on a new document. */
  suggested: boolean
  /** The coming meetings of the type that hold it. */
  meetings: number
} & ({ templateId: number; name?: never } | { name: string; templateId?: never })

export type KindChoices = { id: number; schedules: ScheduleChoice[] }

/** By type id: shown or not, and the keys of the schedules ticked. */
export type ProgrammeSelection = Record<number, { on: boolean; keys: string[] }>

/**
 * What the form opens with: a document that chose its schedules, them; an older document, what it showed (the
 * programme for « parts »; for « services », its duties templates — those it names, else every one — and those made
 * without a template); a new document, each type's suggested schedules, a type suggesting none left off.
 */
export function initialSelection(stored: unknown, kinds: KindChoices[]): ProgrammeSelection {
  const read = readStoredProgrammeConfig(stored)
  return Object.fromEntries(
    kinds.map(kind => {
      const offered = kind.schedules
      if (read == null) {
        const keys = offered.filter(choice => choice.suggested).map(choice => choice.key)
        return [kind.id, { on: keys.length > 0, keys }]
      }
      if (read.shape === 'schedules') {
        const chosen = read.config.kinds.find(each => each.kindId === kind.id)
        const keys = offered
          .filter(choice =>
            choice.templateId != null
              ? (chosen?.scheduleTemplateIds.includes(choice.templateId) ?? false)
              : (chosen?.scheduleNames.includes(choice.name) ?? false),
          )
          .map(choice => choice.key)
        return [kind.id, { on: chosen != null, keys }]
      }
      const old = read.config.templates.find(each => each.templateId === kind.id)
      const shows = (choice: ScheduleChoice) => {
        if (old == null) return false
        if (choice.sort === 'programme') return old.parts
        if (!old.services) return false
        return choice.templateId == null || old.dutyTemplates == null || old.dutyTemplates.includes(choice.templateId)
      }
      return [kind.id, { on: old != null, keys: offered.filter(shows).map(choice => choice.key) }]
    }),
  )
}

/** What the form saves: each type shown with what it ticked, by template and by name; one with nothing ticked left out. */
export function selectionConfig(selection: ProgrammeSelection, kinds: KindChoices[]): ProgrammeScheduleSelection {
  return {
    kinds: kinds.flatMap(kind => {
      const state = selection[kind.id]
      if (state == null || !state.on) return []
      const ticked = kind.schedules.filter(choice => state.keys.includes(choice.key))
      if (ticked.length === 0) return []
      return [
        {
          kindId: kind.id,
          scheduleTemplateIds: ticked.flatMap(choice => (choice.templateId == null ? [] : [choice.templateId])),
          scheduleNames: ticked.flatMap(choice => (choice.name == null ? [] : [choice.name])),
        },
      ]
    }),
  }
}
