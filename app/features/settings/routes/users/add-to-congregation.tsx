import { getFormProps, getInputProps, useForm } from '@conform-to/react'
import { parseWithZod } from '@conform-to/zod/v4'
import { useState } from 'react'
import { data, Form, redirect } from 'react-router'
import { z } from 'zod'
import { commitSession, getSession } from '~/features/authentication/index.server'
import { calendarDay, hasBaptismDate, PERSON_KINDS, type PersonKind, PersonKindField } from '~/features/publishers'
import { linkMemberToAccount } from '~/features/settings/server/link-member-to-account.server'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  requirePermission,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { ConflictError, NotFoundError } from '~/shared/errors/app-error.server'
import type { AccountId } from '~/shared/types/branded'
import { Permission } from '~/shared/types/permission'
import { Button } from '~/shared/ui/button'
import { useFocusError } from '~/shared/ui/hooks/use-focus-error'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { PageHeader } from '~/shared/ui/PageHeader'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { requireParamId } from '~/shared/utils/params.server'
import { safeRedirectUrl } from '~/shared/utils/safe-redirect.server'

import type { Route } from './+types/add-to-congregation'

const addToCongregationSchema = z
  .object({
    kind: z.enum(PERSON_KINDS),
    firstname: z.string().min(1),
    lastname: z.string().min(1),
    gender: z.enum(['male', 'female']),
    birthDate: calendarDay,
    baptismDate: calendarDay,
  })
  .refine(hasBaptismDate, { path: ['baptismDate'] })

export const meta: Route.MetaFunction = () => {
  return [{ title: m.settings_user_add_to_congregation_meta_title() }]
}

// Where to go once the record is created, or on "back": the dashboard's setup checklist sends an
// admin here for their own record and wants them back, other callers land on the account's page.
function returnTarget(request: Request, accountId: number): string {
  return safeRedirectUrl(new URL(request.url).searchParams.get('returnTo'), `/settings/users/${accountId}`)
}

function successMessage(isSelf: boolean, email: string): string {
  return isSelf
    ? m.settings_user_add_to_congregation_self_success()
    : m.settings_user_add_to_congregation_success({ email })
}

export function loader({ request, params, context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)

  requirePermission(permissions, Permission.CanManageUsers)
  requirePermission(permissions, Permission.CanManagePublishers)

  const accountId = requireParamId<AccountId>(params.accountId, '/settings/users')

  return withScopeFromContext(context, async db => {
    const account = await db.userAccount.findUnique({
      where: { id_congregationId: { id: accountId, congregationId: currentUser.congregationId } },
      select: { id: true, email: true, firstname: true, lastname: true, memberId: true },
    })
    if (!account) throw redirect('/settings/users')
    if (account.memberId != null) throw redirect(`/settings/users/${accountId}`)

    return { account, isSelf: account.id === currentUser.id, returnTo: returnTarget(request, accountId) }
  })
}

export default function AddToCongregationPage({ loaderData, actionData }: Route.ComponentProps) {
  const { account, isSelf, returnTo } = loaderData
  const title = isSelf ? m.settings_user_add_to_congregation_self_title() : m.settings_user_add_to_congregation_title()
  useFocusError(actionData)
  const [kind, setKind] = useState<PersonKind>('unbaptized')

  const [form, fields] = useForm({
    lastResult: actionData,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: addToCongregationSchema })
    },
  })

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={title}
        subtitle={
          isSelf ? m.settings_user_add_to_congregation_self_subtitle() : m.settings_user_add_to_congregation_subtitle()
        }
        breadcrumbs={[{ label: m.sidebar_users(), to: '/settings/users' }, { label: title }]}
        backTo={returnTo}
      />

      <Form method="post" {...getFormProps(form)} className="flex max-w-xl flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor={fields.firstname.id}>{m.settings_user_new_firstname_label()}</Label>
            <Input
              {...getInputProps(fields.firstname, { type: 'text' })}
              key={fields.firstname.id}
              defaultValue={account.firstname ?? ''}
              required
            />
            {fields.firstname.errors && <p className="text-destructive text-sm">{fields.firstname.errors}</p>}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={fields.lastname.id}>{m.settings_user_new_lastname_label()}</Label>
            <Input
              {...getInputProps(fields.lastname, { type: 'text' })}
              key={fields.lastname.id}
              defaultValue={account.lastname ?? ''}
              required
            />
            {fields.lastname.errors && <p className="text-destructive text-sm">{fields.lastname.errors}</p>}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={fields.gender.id}>{m.publishers_view_gender_label()}</Label>
          {/* No default — picking gender drives isMale, which gates elder/servant fields downstream. */}
          <Select name="gender" required>
            <SelectTrigger id={fields.gender.id}>
              <SelectValue placeholder={m.publishers_view_gender_label()} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="male">{m.publishers_view_gender_male()}</SelectItem>
              <SelectItem value="female">{m.publishers_view_gender_female()}</SelectItem>
            </SelectContent>
          </Select>
          {fields.gender.errors && <p className="text-destructive text-sm">{fields.gender.errors}</p>}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor={fields.birthDate.id}>{m.publishers_view_birth_date_label()}</Label>
            <Input {...getInputProps(fields.birthDate, { type: 'date' })} key={fields.birthDate.id} />
          </div>
        </div>
        <PersonKindField value={kind} onValueChange={setKind} choices={PERSON_KINDS} error={fields.kind.errors?.[0]} />
        {/* Kept, neither shown nor posted, while another kind is chosen: the date typed comes back with « baptized ». */}
        <fieldset disabled={kind !== 'baptized'} className={kind === 'baptized' ? 'contents' : 'hidden'}>
          <div className="flex flex-col gap-2 sm:max-w-1/2">
            <Label htmlFor={fields.baptismDate.id}>{m.publishers_view_baptism_date_label()}</Label>
            <Input {...getInputProps(fields.baptismDate, { type: 'date' })} key={fields.baptismDate.id} required />
            {fields.baptismDate.errors && (
              <p className="text-destructive text-sm">{m.publishers_form_error_baptism_date()}</p>
            )}
          </div>
        </fieldset>

        <Button type="submit" size="lg" className="self-start">
          {isSelf ? m.settings_user_add_to_congregation_self_title() : m.settings_user_add_to_congregation_submit()}
        </Button>
      </Form>
    </div>
  )
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const congregation = context.get(congregationContext)

  requirePermission(permissions, Permission.CanManageUsers)
  requirePermission(permissions, Permission.CanManagePublishers)

  const accountId = requireParamId<AccountId>(params.accountId, '/settings/users')
  const submission = parseWithZod(await request.formData(), { schema: addToCongregationSchema })

  if (submission.status !== 'success') {
    return data(submission.reply(), { status: 400 })
  }

  const session = await getSession(request.headers.get('Cookie'))

  return withScopeFromContext(context, async db => {
    const account = await db.userAccount.findUnique({
      where: { id_congregationId: { id: accountId, congregationId: currentUser.congregationId } },
      select: { email: true },
    })
    if (!account) throw redirect('/settings/users')

    try {
      await linkMemberToAccount(db, congregation, {
        accountId,
        congregationId: currentUser.congregationId,
        actorId: currentUser.id,
        firstname: submission.value.firstname,
        lastname: submission.value.lastname,
        isMale: submission.value.gender === 'male',
        birthDate: submission.value.birthDate ? new Date(submission.value.birthDate) : null,
        baptismDate:
          submission.value.kind === 'baptized' && submission.value.baptismDate
            ? new Date(submission.value.baptismDate)
            : null,
        isPublisher: submission.value.kind !== 'student',
        isHelder: false,
        isServant: false,
        isAnointed: false,
        publisherGroupId: null,
        phone: '',
        address: '',
      })
    } catch (error) {
      if (error instanceof NotFoundError) throw redirect('/settings/users')
      if (error instanceof ConflictError) {
        session.flash('error', m.settings_user_add_to_congregation_error_conflict())
        return redirect(`/settings/users/${accountId}`, {
          headers: { 'Set-Cookie': await commitSession(session) },
        })
      }
      throw error
    }

    session.flash('success', successMessage(accountId === currentUser.id, account.email))
    return redirect(returnTarget(request, accountId), {
      headers: { 'Set-Cookie': await commitSession(session) },
    })
  })
}
