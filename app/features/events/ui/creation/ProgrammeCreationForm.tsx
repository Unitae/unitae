import { FormSection, SegmentedControl } from '@unitae/ui'
import { Form, Link } from 'react-router'

import {
  type CreationTemplate,
  type ExistingProgramme,
  seriesHasWork,
} from '~/features/events/model/programme-creation'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import type { PersonOption } from '~/shared/ui/PersonDropdown'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { SeriesPreview, SinglePreview } from './CreationPreview'
import { CreationSeriesSections, FieldError } from './CreationSeriesSections'
import { CreationSingleSections } from './CreationSingleSections'
import { submitLabel } from './creation-labels'
import { type CreationMode, useProgrammeCreation } from './use-programme-creation'

/** What the action answers when it refuses: the form's errors, and the programme a taken day already has. */
export interface CreationActionData {
  result: { error?: Record<string, string[] | null> | null }
  existingId?: number
}

interface ProgrammeCreationFormProps {
  templates: CreationTemplate[]
  existing: ExistingProgramme[]
  ahead: ExistingProgramme[]
  /** Whom a « person » question may name (D60). */
  people: PersonOption[]
  today: string
  /** Manages every programme: « Autre évènement ». */
  canManage: boolean
  /** Manages the templates: the way to them when there is no regular meeting. */
  mayEditTemplates: boolean
  week: string | null
  result: CreationActionData | undefined
}

/**
 * The creation page's form: the choices on the left, what they will create on the right, the save bar at the
 * bottom. Field names match `programmeCreationSchema`.
 */
export function ProgrammeCreationForm({
  templates,
  existing,
  ahead,
  people,
  today,
  canManage,
  mayEditTemplates,
  week,
  result,
}: ProgrammeCreationFormProps) {
  const state = useProgrammeCreation({ templates, existing, ahead, today, canFreeform: canManage, week })
  const errors = result?.result.error ?? {}
  const series = state.mode === 'series'
  const mode = series ? 'series' : state.choice === 'freeform' ? 'freeform' : 'single'
  const ready = series ? seriesHasWork(state.count) : state.choice != null

  return (
    <Form method="post" className="flex flex-col gap-4 pb-24">
      <input type="hidden" name="mode" value={mode} />
      {series && state.skippedKeys.map(key => <input key={key} type="hidden" name="skip" value={key} />)}
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[3_1_36rem] flex-col gap-6">
          <FormSection title={m.programs_new_mode_title()} description={m.programs_new_mode_description()}>
            <SegmentedControl<CreationMode>
              aria-label={m.programs_new_mode_title()}
              value={state.mode}
              onValueChange={state.setMode}
              className="col-span-full w-fit"
              options={[
                { value: 'series', label: m.programs_new_mode_series() },
                { value: 'single', label: m.programs_new_mode_single() },
              ]}
            />
          </FormSection>
          {series ? (
            <CreationSeriesSections state={state} errors={errors} today={today} mayEditTemplates={mayEditTemplates} />
          ) : (
            <CreationSingleSections
              state={state}
              templates={templates}
              errors={errors}
              today={today}
              canFreeform={canManage}
              existingId={result?.existingId}
              people={people}
            />
          )}
          <FieldError messages={errors['']} />
        </div>
        <aside className="min-w-0 flex-[1_1_18rem] lg:sticky lg:top-4">
          {series ? <SeriesPreview state={state} today={today} /> : <SinglePreview state={state} />}
        </aside>
      </div>
      <FormSaveBar
        changes={null}
        label={
          <>
            <span className="md:hidden">{m.programs_new_draft_note_short()}</span>
            <span className="max-md:hidden">{m.programs_new_draft_note()}</span>
          </>
        }
      >
        <Button asChild variant="ghost">
          <Link to="/programs">{m.common_cancel()}</Link>
        </Button>
        <SubmitButton disabled={!ready}>
          {series ? submitLabel(state.count) : m.programs_new_submit_single()}
        </SubmitButton>
      </FormSaveBar>
    </Form>
  )
}
