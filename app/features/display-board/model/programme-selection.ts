import {
  type ProgrammeScheduleSelection,
  readStoredProgrammeConfig,
} from '~/features/display-board/schemas/dynamic-config.schema'

// A programme document's choice of schedules in its form (6c, user 2026-11-29): per event type, whether it shows the
// type, and which of the schedules offered it ticks. What the form opens with, and what it saves.

/** A schedule the form offers to choose for a type: by template; made without one, by name, or by key when unnamed. */
export type ScheduleChoice = {
  /** `t<template id>`, `n<name>` or `k<key>`: one key for the form's state, all sorts alike. */
  key: string
  /** Its title: the template's or the schedule's name; null when unnamed, read by its sort. */
  title: string | null
  sort: 'programme' | 'duty'
  /** The type suggests its template: ticked by default on a new document. */
  suggested: boolean
  /** The type's meetings from now on that hold it published. */
  meetings: number
  /** Those that hold it in draft only: it shows once published. */
  drafts: number
} & (
  | { templateId: number; name?: never; scheduleKey?: never }
  | { name: string; templateId?: never; scheduleKey?: never }
  | { scheduleKey: string; templateId?: never; name?: never }
)

/** Whether a stored choice of a type holds this schedule: by template, by name, or by key. */
function chooses(choice: ScheduleChoice, chosen: ProgrammeScheduleSelection['kinds'][number] | undefined) {
  if (chosen == null) return false
  if (choice.templateId != null) return chosen.scheduleTemplateIds.includes(choice.templateId)
  if (choice.name != null) return chosen.scheduleNames.includes(choice.name)
  return choice.scheduleKey != null && chosen.scheduleKeys.includes(choice.scheduleKey)
}

export type KindChoices = { id: number; schedules: ScheduleChoice[] }

/** By type id: shown or not, and the keys of the schedules ticked. */
export type ProgrammeSelection = Record<number, { on: boolean; keys: string[] }>

/**
 * What a type turned on with nothing ticked ticks: its suggested schedules, or for a type suggesting none (an « Autre
 * évènement ») its unnamed ones by key, so a type turned on is never an empty one.
 */
export function defaultKeys(kind: KindChoices): string[] {
  const suggested = kind.schedules.filter(choice => choice.suggested)
  const first = suggested.length > 0 ? suggested : kind.schedules.filter(choice => choice.scheduleKey != null)
  return first.map(choice => choice.key)
}

/**
 * Why a choice is offered: suggested by the type, or how many of its meetings from now on hold it published — by its
 * template, made by hand, unnamed — or, when none does, how many hold it in draft only (it shows once published).
 */
export function choiceReason(
  choice: ScheduleChoice,
): { reason: 'suggested' | 'none' } | { reason: 'draft' | 'used' | 'by-hand' | 'unnamed'; count: number } {
  if (choice.suggested) return { reason: 'suggested' }
  if (choice.meetings === 0) return choice.drafts > 0 ? { reason: 'draft', count: choice.drafts } : { reason: 'none' }
  if (choice.templateId != null) return { reason: 'used', count: choice.meetings }
  if (choice.name != null) return { reason: 'by-hand', count: choice.meetings }
  return { reason: 'unnamed', count: choice.meetings }
}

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
        const keys = offered.filter(choice => chooses(choice, chosen)).map(choice => choice.key)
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

/**
 * What the form saves: each type shown with what it ticked, by template, by name or by key; one with nothing ticked
 * left out.
 */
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
          scheduleKeys: ticked.flatMap(choice => (choice.scheduleKey == null ? [] : [choice.scheduleKey])),
        },
      ]
    }),
  }
}
