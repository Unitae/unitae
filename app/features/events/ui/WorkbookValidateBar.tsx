import { useEffect, useState } from 'react'
import { Link, useFetcher, useSearchParams } from 'react-router'
import {
  WORKBOOK_PROPOSAL_PARAM,
  type WorkbookDecisions,
  type WorkbookProposalView,
} from '~/features/events/model/workbook-planning.type'
import { proposalAnswered, removalsToDecide } from '~/features/events/model/workbook-proposal-rows'
import * as m from '~/i18n/paraglide/messages'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '~/shared/ui/alert-dialog'
import { Button } from '~/shared/ui/button'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import type { WorkbookAnswers } from './WorkbookProposalPanel'

/** The answers as the server takes them: the removals kept, and where each unplaced part goes. */
export function decisionsOf(answers: WorkbookAnswers, fingerprint?: string): WorkbookDecisions {
  return {
    // What the person saw: a proposal changed meanwhile is refused rather than taken as agreed.
    ...(fingerprint ? { fingerprint } : {}),
    keep: Object.entries(answers.removals)
      .filter(([, answer]) => answer === 'keep')
      .map(([id]) => Number(id)),
    place: answers.place,
  }
}

/** Who will be told their part is cancelled: on a published programme, the people of the parts that go or change type. */
export function peopleTold(proposal: WorkbookProposalView, answers: WorkbookAnswers): string[] {
  if (!proposal.published) return []
  const names = Object.entries(proposal.items).flatMap(([id, change]) => {
    if (change.change === 'retype') return change.people
    if (change.change !== 'remove') return []
    return !change.needsDecision || answers.removals[Number(id)] === 'remove' ? change.people : []
  })
  return [...new Set(names)]
}

interface WorkbookValidateBarProps {
  proposal: WorkbookProposalView
  answers: WorkbookAnswers
  pending: number
}

/**
 * « Valider les changements » for the workbook's proposal: waits until every question is answered, asks first on a
 * published programme (members see it, removed people are told), and closes the proposal once saved.
 */
export function WorkbookValidateBar({ proposal, answers, pending }: WorkbookValidateBarProps) {
  const fetcher = useFetcher<{ message?: string; error?: string }>()
  const [, setSearchParams] = useSearchParams()
  const [confirming, setConfirming] = useState(false)
  const answered =
    proposalAnswered(proposal, answers.place) && removalsToDecide(proposal).every(id => answers.removals[id] != null)
  const saving = fetcher.state !== 'idle'
  const told = peopleTold(proposal, answers)
  // Nothing to change and nothing to answer: only « Annuler le cahier » has a use.
  const nothing = pending === 0 && proposal.unplaced.length === 0
  const label = fetcher.data?.error
    ? fetcher.data.error
    : answered
      ? m.programs_workbook_pending({ count: pending })
      : m.programs_workbook_answer_first()

  // Saved: back to the planning as it now is.
  useEffect(() => {
    if (fetcher.state === 'idle' && fetcher.data?.message) {
      setSearchParams(
        params => {
          params.delete(WORKBOOK_PROPOSAL_PARAM)
          return params
        },
        { preventScrollReset: true },
      )
    }
  }, [fetcher.state, fetcher.data, setSearchParams])

  const submit = () => {
    setConfirming(false)
    fetcher.submit(
      { intent: 'apply-workbook', decisions: JSON.stringify(decisionsOf(answers, proposal.fingerprint)) },
      { method: 'post' },
    )
  }

  return (
    <>
      <FormSaveBar changes={null} label={label}>
        <Button asChild variant="ghost">
          <Link to="?" preventScrollReset>
            {m.programs_workbook_cancel()}
          </Link>
        </Button>
        <Button
          disabled={!answered || saving || nothing}
          onClick={() => (proposal.published ? setConfirming(true) : submit())}
        >
          {m.programs_workbook_validate()}
        </Button>
      </FormSaveBar>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{m.programs_workbook_confirm_title()}</AlertDialogTitle>
            <AlertDialogDescription>{m.programs_workbook_confirm_body()}</AlertDialogDescription>
          </AlertDialogHeader>
          <p className="text-muted-foreground text-sm">
            {told.length > 0
              ? m.programs_workbook_confirm_notified({ names: told.join(', ') })
              : m.programs_workbook_confirm_nobody()}
          </p>
          <AlertDialogFooter>
            <AlertDialogCancel>{m.programs_workbook_confirm_back()}</AlertDialogCancel>
            <AlertDialogAction onClick={submit}>{m.programs_workbook_confirm()}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
