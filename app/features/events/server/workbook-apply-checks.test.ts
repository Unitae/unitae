import { describe, expect, it } from 'vitest'
import { PartPresetKey } from '~/features/events/model/part-preset.type'
import { WorkbookPartKind, WorkbookSection } from '~/features/workbook/model/workbook.type'
import type { ProposedPartKind, ProposedWorkbookPart } from '~/features/workbook/model/workbook-proposal.type'
import type { PresetRow } from '~/features/workbook/server/workbook-programme.queries'
import { resolvable } from './workbook-apply-checks'

// The checks an apply makes before it writes: every system type the decisions can need must exist in the congregation.
// Invented rows only.

function preset(key: PartPresetKey): PresetRow {
  return {
    id: 1,
    key,
    isSystem: true,
    name: 'Invented',
    speakerLabel: null,
    readerLabel: null,
    allowExternalSpeaker: false,
    hasReaderSlot: false,
  }
}

function unplaced(
  kind: ProposedPartKind,
  section: WorkbookSection,
): { part: ProposedWorkbookPart; candidates: never[] } {
  return {
    part: { number: 1, section, title: 'Invented part', minutes: 5, kind },
    candidates: [],
  }
}

function planOf(presets: PresetRow[], parts: ReturnType<typeof unplaced>[]) {
  const proposal = {
    changes: [],
    unplaced: parts,
    noTypedParts: false,
    summary: { fill: 0, retype: 0, add: 0, remove: 0, unplaced: parts.length },
  }
  return { items: [], presets, proposal }
}

describe('resolvable', () => {
  it('needs the system type of a part with a slot, when it is left to place', () => {
    const plan = planOf(
      [preset(PartPresetKey.MidweekTalk)],
      [unplaced(WorkbookPartKind.Demonstration, WorkbookSection.Ministry)],
    )
    expect(resolvable(plan)).toBe(false)
  })

  it('does not need the system type of a part with no slot: a discussion never takes a type', () => {
    const plan = planOf([], [unplaced(WorkbookPartKind.Discussion, WorkbookSection.Ministry)])
    expect(resolvable(plan)).toBe(true)
  })
})
