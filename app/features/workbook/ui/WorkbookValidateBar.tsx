import { useEffect, useState } from 'react'
import { Link, useFetcher, useSearchParams } from 'react-router'
import {
  confirmsBeforeValidating,
  decisionsOf,
  peopleTold,
  type WorkbookAnswers,
} from '~/features/workbook/model/workbook-decisions'
import { WORKBOOK_PROPOSAL_PARAM, type WorkbookProposalView } from '~/features/workbook/model/workbook-planning.type'
import { proposalAnswered, removalsToDecide } from '~/features/workbook/model/workbook-proposal-rows'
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

interface WorkbookValidateBarProps {
  proposal: WorkbookProposalView
  answers: WorkbookAnswers
  pending: number
}

/**
 * "Validate the changes" for the workbook's proposal: waits until every question is answered, asks first on a
 * published programme (members see it, removed people are told), and closes the proposal once saved. With nothing to
 * change, validating still marks the programme as filled from the workbook.
 */
export function WorkbookValidateBar({ proposal, answers, pending }: WorkbookValidateBarProps) {
  const fetcher = useFetcher<{ message?: string | null; error?: string }>()
  const [, setSearchParams] = useSearchParams()
  const [confirming, setConfirming] = useState(false)
  const answered =
    proposalAnswered(proposal, answers.place) && removalsToDecide(proposal).every(id => answers.removals[id] != null)
  const saving = fetcher.state !== 'idle'
  const told = peopleTold(proposal, answers)
  // Nothing proposed and nothing to answer: validating only marks the programme (its label says so).
  const nothing = pending === 0 && proposal.unplaced.length === 0
  const label = fetcher.data?.error
    ? fetcher.data.error
    : !answered
      ? m.programs_workbook_answer_first()
      : nothing
        ? m.programs_workbook_nothing()
        : m.programs_workbook_pending({ count: pending })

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
          disabled={!answered || saving}
          onClick={() => (confirmsBeforeValidating(proposal) ? setConfirming(true) : submit())}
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
