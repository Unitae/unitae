import { getFormProps, getInputProps, type SubmissionResult, useForm } from '@conform-to/react'
import { parseWithZod } from '@conform-to/zod/v4'
import { Callout, FormSection } from '@unitae/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Form, Link } from 'react-router'
import type { BoardAppearance } from '~/features/display-board/model/board-appearance'
import type { DisplayWindowInput } from '~/features/display-board/model/display-window'
import { DynamicType } from '~/features/display-board/model/dynamic-document.type'
import type { KindChoices } from '~/features/display-board/model/programme-selection'
import { dynamicDocumentSchema } from '~/features/display-board/schemas/board-document.schema'
import type { getDynamicDocumentData } from '~/features/display-board/server/dynamic-documents.server'
import { AppearanceFields } from '~/features/display-board/ui/dynamic/AppearanceFields'
import { EventsListConfigFields } from '~/features/display-board/ui/dynamic/EventsListConfigFields'
import { ProgrammeConfigFields } from '~/features/display-board/ui/dynamic/ProgrammeConfigFields'
import { TableConfigFields } from '~/features/display-board/ui/dynamic/TableConfigFields'
import { WeekAgendaConfigFields } from '~/features/display-board/ui/dynamic/WeekAgendaConfigFields'
import { AppearancePreview } from '~/features/display-board/ui/forms/AppearancePreview'
import { DisplayFields } from '~/features/display-board/ui/forms/DisplayFields'
import { useLivePreview } from '~/features/display-board/ui/forms/use-live-preview'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import { useFocusError } from '~/shared/ui/hooks/use-focus-error'
import { useFormChanges } from '~/shared/ui/hooks/use-form-changes'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'

type DocumentData = NonNullable<Awaited<ReturnType<typeof getDynamicDocumentData>>>

export interface DynamicFormDefaults {
  title: string
  sectionId: number
  window: DisplayWindowInput
  highlighted: boolean
  dynamicConfig: unknown
}

interface DynamicDocumentFormProps {
  /** Its id; null on a new document, whose type and ref the form then carries. */
  id: number | null
  type: DynamicType
  dynamicRef: string | null
  defaults: DynamicFormDefaults
  appearance: BoardAppearance
  sections: { id: number; name: string }[]
  /** For a programme: each event type with the schedules the document may choose. */
  templates: (KindChoices & { name: string })[]
  /**
   * For a « Liste d’évènements », a « Tableau » or an « Agenda hebdomadaire »: the event kinds it may list, a table's
   * with its duty schedules, an agenda's with the duty schedules holding its conductors.
   */
  kinds: {
    id: number
    name: string
    schedules?: { id: number; name: string }[]
    duties?: { id: number; name: string | null }[]
  }[]
  highlightedOthers: number
  data: DocumentData | null
  congregationName: string
  /** When and where the preview is read: the pioneers’ month and the programme’s week follow them. */
  now: Date
  timeZone: string
  lastResult: SubmissionResult<string[]> | null | undefined
  onCancel?: () => void
  onDirtyChange?: (dirty: boolean) => void
}

/**
 * A dynamic document's form, new or edited: its title and section, when it shows, a programme's content,
 * and its appearance. Beside it, the document with today's data in the appearance being chosen.
 */
export function DynamicDocumentForm({
  id,
  type,
  dynamicRef,
  defaults,
  appearance: savedAppearance,
  sections,
  templates,
  kinds,
  highlightedOthers,
  data,
  congregationName,
  now,
  timeZone,
  lastResult,
  onCancel,
  onDirtyChange,
}: DynamicDocumentFormProps) {
  const isNew = id == null
  const { ref, changes } = useFormChanges()
  const [formElement, setFormElement] = useState<HTMLFormElement | null>(null)
  const attachForm = useCallback(
    (element: HTMLFormElement | null) => {
      ref(element)
      setFormElement(element)
    },
    [ref],
  )
  // The data as the choices now held give it: the saved data while nothing differs from what was saved.
  const preview = useLivePreview({ form: formElement, documentId: id, saved: data })
  useEffect(() => onDirtyChange?.(changes > 0), [changes, onDirtyChange])
  useFocusError(lastResult)
  const [form, fields] = useForm({
    lastResult,
    defaultValue: { title: defaults.title, sectionId: String(defaults.sectionId) },
    onValidate: ({ formData }) => parseWithZod(formData, { schema: dynamicDocumentSchema }),
    shouldValidate: 'onBlur',
    shouldRevalidate: 'onInput',
  })
  // A refused choice of schedules has no field to focus: its message is brought into view instead.
  const contentError = useRef<HTMLDivElement>(null)
  const contentErrors = fields.dynamicConfig.errors?.join(' ')
  // The refusal of the saved choice, whether or not conform has a field for it: the list it sends back names it.
  const configError = fields.dynamicConfig.errors?.[0] ?? lastResult?.error?.dynamicConfig?.[0]
  useEffect(() => {
    if (contentErrors == null) return
    contentError.current?.scrollIntoView({ block: 'center' })
    contentError.current?.focus({ preventScroll: true })
  }, [contentErrors])
  const [title, setTitle] = useState(defaults.title)
  const [appearance, setAppearance] = useState(savedAppearance)

  return (
    // The preview sticks to the top as the form scrolls: the shell needs to know.
    <div className="flex items-start gap-10" data-sticky-content="">
      <Form method="post" {...getFormProps(form)} ref={attachForm} className="flex min-w-0 flex-1 flex-col pb-24">
        <FormSection title={m.board_form_document_title()} description={m.board_form_document_description()}>
          <div className="col-span-full flex flex-col gap-2">
            <Label htmlFor={fields.title.id}>{m.board_form_title_label()}</Label>
            <Input
              {...getInputProps(fields.title, { type: 'text' })}
              autoComplete="off"
              onInput={event => setTitle(event.currentTarget.value)}
            />
            {fields.title.errors && <p className="text-destructive text-sm">{fields.title.errors[0]}</p>}
          </div>
          <div className="col-span-full flex flex-col gap-2">
            <Label htmlFor={fields.sectionId.id}>{m.board_form_section_label()}</Label>
            <Select name={fields.sectionId.name} defaultValue={fields.sectionId.initialValue as string | undefined}>
              <SelectTrigger id={fields.sectionId.id} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sections.map(section => (
                  <SelectItem key={section.id} value={String(section.id)}>
                    {section.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </FormSection>
        <DisplayFields
          defaults={defaults.window}
          highlighted={defaults.highlighted}
          highlightedOthers={highlightedOthers}
          errors={{ from: fields.from.errors, until: fields.until.errors }}
        />
        {type === DynamicType.Programme && templates.length > 0 && (
          <FormSection title={m.board_form_content_title()} description={m.board_form_content_description()}>
            {fields.dynamicConfig.errors && (
              <div ref={contentError} tabIndex={-1} className="col-span-full outline-none">
                <Callout tone="danger" role="alert" title={fields.dynamicConfig.errors[0]} />
              </div>
            )}
            <ProgrammeConfigFields templates={templates} storedConfig={defaults.dynamicConfig} />
          </FormSection>
        )}
        {type === DynamicType.EventsList && (
          <FormSection title={m.board_events_list_kinds_title()} description={m.board_events_list_kinds_description()}>
            {fields.dynamicConfig.errors && (
              <div ref={contentError} tabIndex={-1} className="col-span-full outline-none">
                <Callout tone="danger" role="alert" title={fields.dynamicConfig.errors[0]} />
              </div>
            )}
            <EventsListConfigFields kinds={kinds} storedConfig={defaults.dynamicConfig} />
          </FormSection>
        )}
        {/* A table and an agenda show their refusal on the field it concerns, not in a callout above. */}
        {type === DynamicType.Table && (
          <FormSection title={m.board_table_content_title()} description={m.board_table_content_description()}>
            <TableConfigFields
              kinds={kinds.map(kind => ({ ...kind, schedules: kind.schedules ?? [] }))}
              storedConfig={defaults.dynamicConfig}
              error={configError}
            />
          </FormSection>
        )}
        {type === DynamicType.Week && (
          <FormSection title={m.board_week_content_title()} description={m.board_week_content_description()}>
            <WeekAgendaConfigFields kinds={kinds} storedConfig={defaults.dynamicConfig} error={configError} />
          </FormSection>
        )}
        <FormSection title={m.board_appearance_title()} description={m.board_form_appearance_description()}>
          <AppearanceFields dynamicType={type} value={appearance} onChange={setAppearance} />
        </FormSection>

        {/* After the sections: the first of them draws no rule above it. */}
        {isNew && (
          <>
            <input type="hidden" name="dynamicType" value={type} />
            <input type="hidden" name="dynamicRef" value={dynamicRef ?? ''} />
          </>
        )}
        {(isNew || changes > 0) && (
          <FormSaveBar changes={isNew ? null : changes}>
            {isNew ? (
              <Button variant="ghost" asChild>
                <Link to="/board/documents/new-dynamic">{m.common_cancel()}</Link>
              </Button>
            ) : (
              <Button type="button" variant="ghost" onClick={onCancel}>
                {m.common_cancel()}
              </Button>
            )}
            <SubmitButton>{isNew ? m.board_form_add_submit() : m.common_save()}</SubmitButton>
          </FormSaveBar>
        )}
      </Form>
      <div className="sticky top-6 w-[480px] shrink-0 max-xl:hidden">
        <AppearancePreview
          data={preview.data}
          status={preview.status}
          appearance={appearance}
          title={title}
          congregationName={congregationName}
          now={now}
          timeZone={timeZone}
          pdfUrl={id == null ? null : `/board/dynamic/${id}/pdf`}
          unsaved={changes > 0}
        />
      </div>
    </div>
  )
}
