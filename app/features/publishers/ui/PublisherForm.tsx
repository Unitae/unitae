import { getFormProps, useForm } from '@conform-to/react'
import { parseWithZod } from '@conform-to/zod/v4'
import { FormSection, SegmentedControl } from '@unitae/ui'
import { type ReactNode, useEffect, useState } from 'react'
import { Form } from 'react-router'

import { PERSON_KINDS, type PersonKind, personKindChoices, personKindOf } from '~/features/publishers/model/person-kind'
import { publisherFormSchema } from '~/features/publishers/schemas/publisher.schema'
import * as m from '~/i18n/paraglide/messages'
import { Checkbox } from '~/shared/ui/checkbox'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import { useFocusError } from '~/shared/ui/hooks/use-focus-error'
import { useFormChanges } from '~/shared/ui/hooks/use-form-changes'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { formatGroupName } from '~/shared/utils/format-group-name'

import { PersonKindField } from './PersonKindField'
import { countPublisherFormChanges } from './publisher-form-changes'

const NO_GROUP = '__none__'
type Gender = 'male' | 'female'
type Nomination = 'none' | 'servant' | 'elder'

/** The person as the form starts: an existing record, or nothing for a new one. */
export interface PublisherFormValues {
  firstname: string
  lastname: string
  isMale: boolean | null
  birthDate: Date | null
  baptismDate: Date | null
  arrivedAt: Date | null
  phone: string
  email: string
  address: string
  publisherGroupId: number | null
  isPublisher: boolean
  isAnointed: boolean
  isHelder: boolean
  isServant: boolean
}

interface PublisherFormProps {
  values?: PublisherFormValues
  groups: { id: number; name: string }[]
  /** The group this person oversees or assists: they belong in it, and may not be moved to any other. */
  ledGroup?: { id: number; name: string } | null
  /** Whether the reader may switch this person between student and publisher. */
  canSwitchStudent?: boolean
  /** A new publisher's arrival date: today, on the congregation's calendar. */
  arrivalDefault?: string
  /** Their login's own e-mail, said apart from the contact one. */
  loginEmail?: string | null
  actionData: unknown
  /** After the four sections, e.g. where the pioneer service is managed. */
  after?: ReactNode
  /** Cancel, then the primary save, for the save bar. */
  actions: ReactNode
  onDirtyChange: (dirty: boolean) => void
}

// Date-only values are stored at UTC midnight: their ISO day is the calendar day, whatever the reader's zone.
const day = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : '')

function nominationOf(values?: PublisherFormValues): Nomination {
  if (values?.isHelder) return 'elder'
  if (values?.isServant) return 'servant'
  return 'none'
}

/** The publisher form of the new and edit pages: who the person is, how to reach them, their group, their baptism. */
export function PublisherForm({
  values,
  groups,
  ledGroup,
  canSwitchStudent = true,
  arrivalDefault,
  loginEmail,
  actionData,
  after,
  actions,
  onDirtyChange,
}: PublisherFormProps) {
  const creating = values == null
  const { ref, changes } = useFormChanges(countPublisherFormChanges)
  useEffect(() => onDirtyChange(changes > 0), [changes, onDirtyChange])
  useFocusError(actionData as never)
  const [form, fields] = useForm({
    lastResult: actionData as never,
    shouldValidate: 'onBlur',
    shouldRevalidate: 'onInput',
    onValidate: ({ formData }) => parseWithZod(formData, { schema: publisherFormSchema }),
  })
  const [gender, setGender] = useState<Gender | null>(values?.isMale == null ? null : values.isMale ? 'male' : 'female')
  const [kind, setKind] = useState<PersonKind>(values ? personKindOf(values) : 'unbaptized')
  const invalid = (name: keyof typeof fields) => fields[name].errors != null
  // The appointment is not shown for a sister: what refuses it is said on the choice that took it away.
  const nominationError = fields.nomination.errors?.[0]

  return (
    <Form method="post" {...getFormProps(form)} ref={ref} className="flex flex-col pb-24">
      <KindSection
        stored={values ? personKindOf(values) : null}
        kind={kind}
        onKindChange={setKind}
        canSwitchStudent={canSwitchStudent}
        error={fields.kind.errors?.[0]}
      />

      <FormSection title={m.publishers_form_identity()} description={m.publishers_form_identity_hint()}>
        <Field
          id="firstname"
          label={m.publishers_form_firstname()}
          error={invalid('firstname') && m.publishers_form_error_firstname()}
        >
          <Input
            id="firstname"
            name="firstname"
            defaultValue={values?.firstname}
            required
            aria-invalid={invalid('firstname')}
          />
        </Field>
        <Field
          id="lastname"
          label={m.publishers_form_lastname()}
          error={invalid('lastname') && m.publishers_form_error_lastname()}
        >
          <Input
            id="lastname"
            name="lastname"
            defaultValue={values?.lastname}
            required
            aria-invalid={invalid('lastname')}
          />
        </Field>
        <Field
          label={m.publishers_form_brother_or_sister()}
          error={invalid('gender') ? m.publishers_form_error_gender() : gender === 'female' && nominationError}
        >
          <input type="hidden" name="gender" value={gender ?? ''} />
          <SegmentedControl
            aria-label={m.publishers_form_brother_or_sister()}
            options={[
              { value: 'male', label: m.publishers_form_brother() },
              { value: 'female', label: m.publishers_form_sister() },
            ]}
            value={gender}
            onValueChange={setGender}
          />
        </Field>
        <Field
          id="birthDate"
          label={m.publishers_form_birth_date()}
          error={invalid('birthDate') && m.publishers_form_error_date()}
        >
          <Input id="birthDate" name="birthDate" type="date" defaultValue={day(values?.birthDate ?? null)} />
        </Field>
      </FormSection>

      <FormSection title={m.publishers_record_contact()} description={m.publishers_form_contact_hint()}>
        <Field id="phone" label={m.publishers_form_phone()} error={invalid('phone') && m.publishers_form_error_phone()}>
          <Input id="phone" name="phone" type="tel" defaultValue={values?.phone} aria-invalid={invalid('phone')} />
        </Field>
        <Field
          id="email"
          label={m.publishers_record_email()}
          error={invalid('email') && m.publishers_form_error_email()}
          hint={loginEmail ? m.publishers_form_email_login_hint({ email: loginEmail }) : undefined}
        >
          <Input id="email" name="email" type="email" defaultValue={values?.email} aria-invalid={invalid('email')} />
        </Field>
        <Field id="address" label={m.publishers_record_address()} className="col-span-full">
          <Input id="address" name="address" defaultValue={values?.address} />
        </Field>
      </FormSection>

      <FormSection title={m.publishers_record_congregation()} description={m.publishers_form_congregation_hint()}>
        <GroupField
          groups={groups}
          ledGroup={ledGroup}
          initial={values?.publisherGroupId ?? null}
          error={fields.group.errors?.[0]}
        />
        <Field
          id="arrivedAt"
          label={m.publishers_form_arrived_at()}
          hint={m.publishers_form_arrived_at_hint()}
          error={invalid('arrivedAt') && m.publishers_form_error_date()}
        >
          <Input
            id="arrivedAt"
            name="arrivedAt"
            type="date"
            defaultValue={creating ? arrivalDefault : day(values.arrivedAt)}
          />
        </Field>
      </FormSection>

      <BaptismFields
        shown={kind === 'baptized'}
        values={values}
        brother={gender === 'male'}
        dateInvalid={invalid('baptismDate')}
        nominationError={nominationError}
      />

      {after}

      {(creating || changes > 0) && <FormSaveBar changes={creating ? null : changes}>{actions}</FormSaveBar>}
    </Form>
  )
}

/**
 * What only a baptized publisher has: their baptism date, being anointed and, for a brother, an appointment.
 * Kept while another kind is chosen, but neither shown nor posted: choosing « baptized » again brings back what was typed.
 */
function BaptismFields({
  shown,
  values,
  brother,
  dateInvalid,
  nominationError,
}: {
  shown: boolean
  values?: PublisherFormValues
  brother: boolean
  dateInvalid: boolean
  nominationError?: string
}) {
  const [nomination, setNomination] = useState<Nomination>(nominationOf(values))
  return (
    <fieldset disabled={!shown} className={shown ? 'contents' : 'hidden'}>
      {/* First in its fieldset, but not in the form: it keeps the line above it. */}
      <FormSection
        title={m.publishers_form_baptism_section()}
        description={m.publishers_form_baptism_section_hint()}
        className="first:border-t first:pt-6"
      >
        <Field
          id="baptismDate"
          label={m.publishers_form_baptism_date()}
          hint={m.publishers_form_baptism_hint()}
          error={dateInvalid && m.publishers_form_error_baptism_date()}
        >
          <Input
            id="baptismDate"
            name="baptismDate"
            type="date"
            defaultValue={day(values?.baptismDate ?? null)}
            required
            aria-invalid={dateInvalid}
          />
        </Field>
        <div className="flex min-h-9 items-center gap-2.5 self-end">
          <Checkbox id="isAnointed" name="isAnointed" defaultChecked={values?.isAnointed} />
          <Label htmlFor="isAnointed" className="font-normal">
            {m.publishers_form_anointed()}
          </Label>
        </div>
        {brother && (
          <Field label={m.publishers_record_nomination()} error={nominationError} className="col-span-full">
            <input type="hidden" name="nomination" value={nomination} />
            <SegmentedControl
              aria-label={m.publishers_record_nomination()}
              className="max-w-120"
              options={[
                { value: 'none', label: m.publishers_form_nomination_none() },
                { value: 'servant', label: m.publishers_record_servant() },
                { value: 'elder', label: m.publishers_record_elder() },
              ]}
              value={nomination}
              onValueChange={setNomination}
            />
          </Field>
        )}
      </FormSection>
    </fieldset>
  )
}

/** Which kind of person this is: for someone already on record (`stored`), the kinds they may become. */
function KindSection({
  stored,
  kind,
  onKindChange,
  canSwitchStudent,
  error,
}: {
  stored: PersonKind | null
  kind: PersonKind
  onKindChange: (kind: PersonKind) => void
  canSwitchStudent: boolean
  error?: string
}) {
  return (
    <FormSection title={m.publishers_form_kind_section()} description={m.publishers_form_kind_section_hint()}>
      {stored && <input type="hidden" name="openedKind" value={stored} />}
      <PersonKindField
        value={kind}
        onValueChange={onKindChange}
        choices={stored ? personKindChoices(stored, canSwitchStudent) : PERSON_KINDS}
        note={kindNote(stored, canSwitchStudent)}
        error={error}
      />
    </FormSection>
  )
}

/** Why « student » is missing from the choices, for a baptized publisher or a reader who may not switch. */
function kindNote(stored: PersonKind | null, canSwitchStudent: boolean): string | null {
  if (stored === 'baptized') return m.publishers_form_kind_note_baptized()
  return stored != null && !canSwitchStudent ? m.publishers_form_kind_note_rights() : null
}

/**
 * Their field service group. A group's overseer or assistant belongs in the group they lead: once in it, the choice is
 * locked and the hint says how to move them; still elsewhere (older data), the hint says it is the only group they may
 * go to. A refusal from a stale page, or for another group, shows under it.
 */
function GroupField({
  groups,
  ledGroup,
  initial,
  error,
}: {
  groups: { id: number; name: string }[]
  ledGroup?: { id: number; name: string } | null
  initial: number | null
  error?: string
}) {
  const [group, setGroup] = useState(initial != null ? String(initial) : NO_GROUP)
  const locked = ledGroup != null && ledGroup.id === initial
  return (
    <Field
      id="group"
      label={m.publishers_form_field_service_group()}
      hint={ledGroupHint(ledGroup, locked)}
      error={error}
    >
      <input type="hidden" name="group" value={group === NO_GROUP ? '' : group} />
      <Select value={group} onValueChange={setGroup} disabled={locked}>
        <SelectTrigger id="group" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_GROUP}>{m.publishers_form_no_group()}</SelectItem>
          {groups.map(option => (
            <SelectItem key={option.id} value={String(option.id)}>
              {formatGroupName(option.name)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

/** How to move a group's leader: change the group's leaders first, or, still elsewhere, only into their own group. */
function ledGroupHint(ledGroup: { name: string } | null | undefined, locked: boolean): string | undefined {
  if (ledGroup == null) return undefined
  const name = formatGroupName(ledGroup.name)
  return locked ? m.publishers_form_group_led_hint({ name }) : m.publishers_form_group_led_elsewhere_hint({ name })
}

interface FieldProps {
  id?: string
  label: string
  hint?: string
  error?: string | false
  className?: string
  children: ReactNode
}

function Field({ id, label, hint, error, className, children }: FieldProps) {
  return (
    <div className={className ? `flex flex-col gap-2 ${className}` : 'flex flex-col gap-2'}>
      {id ? <Label htmlFor={id}>{label}</Label> : <span className="font-medium text-sm">{label}</span>}
      {children}
      {hint && !error && <p className="text-faint text-xs">{hint}</p>}
      {error && <p className="text-destructive text-xs">{error}</p>}
    </div>
  )
}
