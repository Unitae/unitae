import { Form, Link } from 'react-router'

import type { AudienceChoices } from '~/features/events/model/audience-form'
import type { CreationTemplate } from '~/features/events/model/programme-creation'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import type { PersonOption } from '~/shared/ui/PersonDropdown'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { SinglePreview } from './CreationPreview'
import { CreationSingleSections } from './CreationSingleSections'
import { type CreationActionData, standingRefusal } from './creation-errors'
import { FieldError } from './creation-fields'
import { useProgrammeCreation } from './use-programme-creation'

interface ProgrammeCreationFormProps {
  templates: CreationTemplate[]
  /** Whom a « person » question may name (D60). */
  people: PersonOption[]
  /** What « Pour qui » offers (D81). */
  audienceChoices: AudienceChoices
  today: string
  /** Manages every programme: « Autre évènement ». */
  canManage: boolean
  /** The day the page opened on, else none. */
  day: string | null
  result: CreationActionData | undefined
}

/**
 * « Créer un nouvel évènement » (D74): one event of any kind, on one day. The choices on the left, what they will create
 * on the right, the save bar at the bottom. Anything that recurs is a repetition. Field names match
 * `programmeCreationSchema`.
 */
export function ProgrammeCreationForm({
  templates,
  people,
  audienceChoices,
  today,
  canManage,
  day,
  result,
}: ProgrammeCreationFormProps) {
  const state = useProgrammeCreation({ templates, canFreeform: canManage, day })
  const { errors, existingId } = standingRefusal(result, state)

  return (
    // Refused by the server, under its field: the date field holds a hidden native one, whose own refusal says nothing.
    <Form method="post" noValidate className="flex flex-col gap-4 pb-24">
      <input type="hidden" name="mode" value={state.choice === 'freeform' ? 'freeform' : 'single'} />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[3_1_36rem] flex-col gap-6">
          <CreationSingleSections
            state={state}
            templates={templates}
            errors={errors}
            today={today}
            canFreeform={canManage}
            existingId={existingId}
            people={people}
            audienceChoices={audienceChoices}
          />
          <FieldError messages={errors['']} />
        </div>
        <aside className="min-w-0 flex-[1_1_18rem] lg:sticky lg:top-4">
          <SinglePreview state={state} />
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
        <SubmitButton disabled={state.choice == null}>{m.programs_new_submit_single()}</SubmitButton>
      </FormSaveBar>
    </Form>
  )
}
