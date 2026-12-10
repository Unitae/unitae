import { type ReactNode, useState } from 'react'
import type { WorkbookAnswers } from '~/features/events/model/workbook-decisions'
import type { WorkbookPanelState } from '~/features/events/model/workbook-planning.type'
import type { PartAssignment } from './EventProgrammePanel'
import { WorkbookProposalPanel } from './WorkbookProposalPanel'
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
 * The answers belong to the proposal they were given on: a proposal that changed (its fingerprint) starts unanswered,
 * and the bar keeps its own outcome across that change, so a refused apply still says why.
 */
export function WorkbookProgramme({ workbook, parts, presetNames, children }: WorkbookProgrammeProps) {
  const proposal = workbook?.status === 'proposed' ? workbook.proposal : null
  const fingerprint = proposal?.fingerprint ?? ''
  const [held, setHeld] = useState<{ fingerprint: string; answers: WorkbookAnswers }>({
    fingerprint: '',
    answers: NO_ANSWERS,
  })
  if (proposal != null) {
    const answers = held.fingerprint === fingerprint ? held.answers : NO_ANSWERS
    const setAnswers = (next: WorkbookAnswers) => setHeld({ fingerprint, answers: next })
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
