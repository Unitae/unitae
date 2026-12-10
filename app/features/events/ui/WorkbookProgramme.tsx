import { type ReactNode, useState } from 'react'
import type { WorkbookPanelState } from '~/features/events/model/workbook-planning.type'
import type { PartAssignment } from './EventProgrammePanel'
import { type WorkbookAnswers, WorkbookProposalPanel } from './WorkbookProposalPanel'
import { WorkbookStrip } from './WorkbookStrip'
import { WorkbookValidateBar } from './WorkbookValidateBar'

const NO_ANSWERS: WorkbookAnswers = { removals: {}, place: {} }

interface WorkbookProgrammeProps {
  workbook: WorkbookPanelState | undefined
  parts: PartAssignment[]
  presetNames: Map<number, string>
  /** The programme panel as it is without the workbook. */
  children: ReactNode
}

/**
 * The programme on « Modifier le planning » with the workbook: the bar above the usual panel, or, while the
 * workbook's proposal is open, the proposal and its validate bar in its place (nothing to drag or edit until then).
 */
export function WorkbookProgramme({ workbook, parts, presetNames, children }: WorkbookProgrammeProps) {
  const [answers, setAnswers] = useState<WorkbookAnswers>(NO_ANSWERS)
  if (workbook?.status === 'proposed') {
    const { proposal } = workbook
    const pending = Object.keys(proposal.items).length + proposal.added.length
    return (
      <>
        <WorkbookProposalPanel
          parts={parts}
          presetNames={presetNames}
          proposal={proposal}
          answers={answers}
          onAnswer={setAnswers}
          pending={pending}
        />
        <WorkbookValidateBar proposal={proposal} answers={answers} pending={pending} />
        {/* Room for the bar pinned at the bottom. */}
        <div aria-hidden="true" className="h-20" />
      </>
    )
  }
  return (
    <>
      {workbook != null && workbook.status !== 'hidden' && <WorkbookStrip state={workbook} />}
      {children}
    </>
  )
}
