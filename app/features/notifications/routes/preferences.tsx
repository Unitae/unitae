import { parseWithZod } from '@conform-to/zod/v4'
import { Callout, Panel, SectionHeading } from '@unitae/ui'
import { data, useFetcher } from 'react-router'
import { HelpEntryButton } from '~/features/help'
import { HIDDEN_PUSH_TITLE } from '~/features/notifications/model/push-device'
import * as m from '~/i18n/paraglide/messages'
import {
  congregationContext,
  currentAccountContext,
  permissionsContext,
  withScopeFromContext,
} from '~/shared/auth/route-context.server'
import { isDemoCongregation } from '~/shared/domain/demo-mode.server'
import { AccountPage } from '~/shared/ui/AccountPage'
import { Checkbox } from '~/shared/ui/checkbox'
import { SettingRow } from '~/shared/ui/SettingRow'
import { Switch } from '~/shared/ui/switch'
import type { NotificationTypeView } from '../model/notification-preference.type'
import { hideDetailsSchema, togglePreferenceSchema } from '../schemas/preference.schema'
import { derivePreferenceCategories } from '../server/preference-categories.server'
import { reachableNotificationTypes } from '../server/preference-reach.server'
import {
  getUserPreferences,
  type NoticeChannel,
  pushHidesDetailsOf,
  setPushHidesDetails,
  togglePreference,
} from '../server/preferences.server'
import { pushDevicesOf } from '../server/push-devices.queries'
import { pushKeys } from '../server/push-keys.server'
import { PushDevices } from '../ui/PushDevices'

import type { Route } from './+types/preferences'

// Opening, closing or swapping the « ? » article changes only `?help=`: the page keeps its data.
export { skipRevalidationForHelpPanel as shouldRevalidate } from '~/features/help'

export const meta: Route.MetaFunction = () => {
  return [{ title: `${m.account_section_notifications()} - Unitae` }]
}

export function loader({ context }: Route.LoaderArgs) {
  const account = context.get(currentAccountContext)
  const permissions = context.get(permissionsContext)

  const reader = { congregationId: account.congregationId, userId: account.id }
  const congregation = context.get(congregationContext)
  return withScopeFromContext(context, async db => {
    // One query at a time: the transaction client runs one query at a time.
    const preferences = await getUserPreferences(db, account.id)
    const reachable = await reachableNotificationTypes(db, {
      accountId: account.id,
      congregationId: account.congregationId,
      hasMember: account.memberId != null,
      leadsGroup: account.member?.responsibleFor != null || account.member?.deputyFor != null,
      permissions,
    })
    const noMail = new Set(preferences.filter(p => !p.enabled).map(p => p.notificationType))
    const noPush = new Set(preferences.filter(p => !p.push).map(p => p.notificationType))
    // Only the types that can reach this account; a category-wide « off » (`board.*`) still counts.
    const categories = derivePreferenceCategories(reachable).map(category => ({
      ...category,
      types: category.types.map(type => ({
        ...type,
        enabled: !noMail.has(type.type) && !noMail.has(`${category.key}.*`),
        push: !noPush.has(type.type) && !noPush.has(`${category.key}.*`),
      })),
    }))
    const devices = await pushDevicesOf(db, reader)
    const hideDetails = (await pushHidesDetailsOf(db, reader)) ?? false
    // Not offered in a visitor's demo copy, which pushes nothing; nor when the keys cannot be had (said by pushKeys).
    const publicKey = isDemoCongregation(congregation)
      ? null
      : await pushKeys()
          .then(keys => keys.publicKey)
          .catch(() => null)
    return { email: account.email, categories, devices, publicKey, hideDetails }
  })
}

export async function action({ request, context }: Route.ActionArgs) {
  const currentUser = context.get(currentAccountContext)
  const formData = await request.formData()
  // "Hide details": one switch for the whole account.
  const hide = hideDetailsSchema.safeParse(Object.fromEntries(formData))
  if (hide.success) {
    const reader = { congregationId: currentUser.congregationId, userId: currentUser.id }
    const saved = await withScopeFromContext(context, db => setPushHidesDetails(db, reader, hide.data.hideDetails))
    return saved ? { ok: true } : data({ ok: false }, { status: 409 })
  }
  const submission = parseWithZod(formData, { schema: togglePreferenceSchema })

  if (submission.status !== 'success') {
    return data(submission.reply(), { status: 400 })
  }

  const { notificationType, enabled, channel } = submission.value

  await withScopeFromContext(context, async db => {
    await togglePreference(db, currentUser.id, currentUser.congregationId, notificationType, enabled, channel)
  })

  return { ok: true }
}

export default function NotificationPreferencesPage({ loaderData }: Route.ComponentProps) {
  const { email, categories, devices, publicKey, hideDetails } = loaderData

  return (
    <AccountPage
      help={<HelpEntryButton slug="notifications" />}
      title={m.account_section_notifications()}
      subtitle={m.account_notifications_subtitle({ email })}
    >
      <PushDevices devices={devices} publicKey={publicKey} />
      {/* Nothing to hide where this instance pushes nothing (its keys unavailable, a visitor's demo copy). */}
      {publicKey != null && <LockScreen hidden={hideDetails} />}
      {categories.length === 0 ? (
        <p className="text-muted-foreground text-sm">{m.account_notifications_empty()}</p>
      ) : (
        // The help capture frames this: Panel passes no attribute through.
        <div data-notification-choices="">
          <Panel className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b text-faint text-xs uppercase tracking-wide">
                  <th scope="col" className="px-4.5 py-2.5 text-left font-medium">
                    {m.push_column_notice()}
                  </th>
                  <th scope="col" className="w-20 px-2 py-2.5 text-center font-medium">
                    {m.push_column_email()}
                  </th>
                  <th scope="col" className="w-20 px-2 py-2.5 text-center font-medium">
                    {m.push_column_push()}
                  </th>
                </tr>
              </thead>
              {categories.map(category => (
                <tbody key={category.key}>
                  <tr className="border-b bg-sidebar">
                    <th scope="rowgroup" colSpan={3} className="px-4.5 py-2 text-left font-semibold">
                      {category.label}
                      {category.hint && <span className="ml-2 font-normal text-faint">{category.hint}</span>}
                    </th>
                  </tr>
                  {category.types.map(type => (
                    <PreferenceRow key={type.type} type={type} />
                  ))}
                </tbody>
              ))}
            </table>
          </Panel>
        </div>
      )}
      <p className="text-faint text-sm leading-relaxed">
        {m.push_matrix_note()} {m.account_notifications_note()}
      </p>
    </AccountPage>
  )
}

/** One notice: its e-mail and its push, each saved at once; a critical one keeps its e-mail on, locked. */
function PreferenceRow({ type }: { type: NotificationTypeView & { enabled: boolean; push: boolean } }) {
  return (
    <tr className="border-b last:border-b-0">
      <th scope="row" className="px-4.5 py-3 text-left font-normal">
        <span className="font-medium">{type.label}</span>
        {(type.critical || type.description) && (
          <span className="block text-faint leading-relaxed">
            {type.critical ? m.account_notifications_always() : type.description}
          </span>
        )}
      </th>
      <ChannelCell type={type} channel="email" on={type.critical || type.enabled} locked={type.critical} />
      <ChannelCell type={type} channel="push" on={type.push} />
    </tr>
  )
}

interface ChannelCellProps {
  type: NotificationTypeView
  channel: NoticeChannel
  on: boolean
  locked?: boolean
}

function ChannelCell({ type, channel, on, locked }: ChannelCellProps) {
  const fetcher = useFetcher()
  const optimistic = fetcher.formData ? fetcher.formData.get('enabled') === 'true' : on
  const label = channel === 'email' ? m.push_email_for({ label: type.label }) : m.push_push_for({ label: type.label })
  return (
    <td className="px-2 py-3 text-center">
      <Checkbox
        checked={optimistic}
        disabled={locked}
        aria-label={label}
        className="size-5 max-sm:size-6"
        onCheckedChange={checked => {
          fetcher.submit(
            { notificationType: type.type, enabled: String(checked === true), channel },
            { method: 'post' },
          )
        }}
      />
    </td>
  )
}

/** "On the lock screen": "Hide details" for the whole account, with what a push then looks like. */
function LockScreen({ hidden }: { hidden: boolean }) {
  const fetcher = useFetcher<{ ok: boolean }>()
  const shown = fetcher.formData ? fetcher.formData.get('hideDetails') === 'true' : hidden
  // Said, never a switch that quietly goes back: a privacy choice must not be lost unnoticed.
  const failed = fetcher.state === 'idle' && fetcher.data?.ok === false
  return (
    <section aria-labelledby="push-lock-screen" className="flex flex-col gap-2.5">
      <SectionHeading id="push-lock-screen" title={m.push_lock_title()} />
      <Panel>
        <SettingRow htmlFor="push-hide-details" title={m.push_hide_details()} description={m.push_hide_details_body()}>
          <Switch
            id="push-hide-details"
            checked={shown}
            onCheckedChange={checked => fetcher.submit({ hideDetails: String(checked) }, { method: 'post' })}
          />
        </SettingRow>
        <figure className="mx-4.5 mb-3.5 flex items-start gap-2.5 rounded-xl bg-muted px-3 py-2.5 text-sm">
          <figcaption className="sr-only">{m.push_preview_label()}</figcaption>
          <span className="grid size-7 shrink-0 place-content-center rounded-md bg-foreground font-semibold text-background text-xs">
            U
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="font-semibold">{shown ? HIDDEN_PUSH_TITLE : m.push_preview_title()}</span>
            <span className="text-muted-foreground">{shown ? m.push_hidden_body() : m.push_preview_body()}</span>
          </span>
        </figure>
        {failed && (
          <div className="border-t px-4.5 py-3">
            <Callout tone="danger" role="alert" title={m.push_hide_failed()} />
          </div>
        )}
      </Panel>
    </section>
  )
}
