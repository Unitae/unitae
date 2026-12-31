import { getFormProps, getInputProps, useForm } from '@conform-to/react'
import { parseWithZod } from '@conform-to/zod/v4'
import { FormSection } from '@unitae/ui'
import { data, redirect } from 'react-router'
import { HelpEntryButton } from '~/features/help'
import { territorySettingsSchema } from '~/features/settings/schemas/territory-settings.schema'
import { loadTerritorySettings } from '~/features/settings/server/load-territory-settings.server'
import { updateTerritorySettings } from '~/features/settings/server/territory-settings.server'
import { DurationInput } from '~/features/settings/ui/DurationInput'
import { SettingsField } from '~/features/settings/ui/SettingsField'
import { SettingsForm } from '~/features/settings/ui/SettingsForm'
import { SettingsHeader } from '~/features/settings/ui/SettingsHeader'
import { TerritoryDisplaySection } from '~/features/settings/ui/TerritoryDisplaySection'
import { ZipChips } from '~/features/settings/ui/ZipChips'
import {
  banoUrlWriteError,
  getAllowedZips,
  getMapArea,
  parseZips,
  serializeZips,
} from '~/features/territories/index.server'
import * as m from '~/i18n/paraglide/messages'
import { currentAccountContext, permissionsContext, withScopeFromContext } from '~/shared/auth/route-context.server'
import type { TransactionClient } from '~/shared/infra/db.server'
import { getMapTiles } from '~/shared/infra/map-tiles.server'
import { Permission } from '~/shared/types/permission'
import { TerritorySettingKey } from '~/shared/types/territory-setting-key'
import { Input } from '~/shared/ui/input'
import { redirectWithToast } from '../_toast.server'

import type { Route } from './+types/settings'

// Opening, closing or swapping the « ? » article changes only `?help=`: the page keeps its data.
export { skipRevalidationForHelpPanel as shouldRevalidate } from '~/features/help'

export const meta: Route.MetaFunction = () => {
  return [{ title: m.settings_territories_meta_title() }]
}

/** A stored count, or its default when it is missing or was saved empty by an older page. */
function positiveOr(stored: string | undefined, fallback: number): number {
  const value = Number(stored)
  return Number.isInteger(value) && value > 0 ? value : fallback
}

export function loader({ context }: Route.LoaderArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  const canManageTerritories = permissions.has(Permission.CanConfigureTerritorySettings)

  if (!canManageTerritories) {
    throw redirect('/')
  }

  return withScopeFromContext(context, async db => {
    const hasMapTiles = getMapTiles() != null
    // One query at a time: the transaction client runs one query at a time.
    const zips = await getAllowedZips(db)
    const settings = await loadTerritorySettings(db, currentUser.congregationId)
    // Only an instance without a base map offers the area to cut one to.
    const mapArea = hasMapTiles ? null : await getMapArea(db, currentUser.congregationId)

    return {
      zips: serializeZips(zips),
      banoUrl: settings[TerritorySettingKey.BanoUrl] ?? '',
      prospectionValidity: positiveOr(settings[TerritorySettingKey.ProspectionValidity], 24),
      mapTabActivated: settings[TerritorySettingKey.MapTabActive] === 'true',
      zoneListActivated: settings[TerritorySettingKey.ZoneListActive] !== 'false',
      zoneCardListActivated: settings[TerritorySettingKey.ZoneCardListActive] === 'true',
      hasMapTiles,
      hasMapArea: mapArea != null,
      pmrActivated: settings[TerritorySettingKey.PmrActive] === 'true',
    }
  })
}

export default function TerritorySettingsPage({ loaderData, actionData }: Route.ComponentProps) {
  const { zips, banoUrl, prospectionValidity } = loaderData
  const [form, fields] = useForm({
    lastResult: actionData,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: territorySettingsSchema })
    },
  })

  return (
    <div className="flex max-w-4xl flex-col">
      <SettingsHeader
        title={m.settings_territories_title()}
        subtitle={m.settings_territories_subtitle()}
        help={<HelpEntryButton slug="territories-settings" />}
      />

      <SettingsForm {...getFormProps(form)} savedKey={JSON.stringify(loaderData)} errors={form.errors}>
        <FormSection
          title={m.settings_territories_prospection_title()}
          description={m.settings_territories_prospection_hint()}
        >
          <SettingsField
            id={fields['bano-url'].id}
            label={m.settings_territories_bano_url_label()}
            hint={m.settings_territories_bano_url_hint()}
            error={fields['bano-url'].errors?.[0]}
            className="col-span-full"
          >
            <Input
              {...getInputProps(fields['bano-url'], { type: 'url' })}
              key={fields['bano-url'].id}
              placeholder={m.settings_territories_bano_url_placeholder()}
              defaultValue={banoUrl}
            />
          </SettingsField>
          <SettingsField
            id="zips-draft"
            label={m.settings_territories_zips_label()}
            hint={m.settings_territories_zips_hint()}
            error={fields.zips.errors?.[0]}
            className="col-span-full"
          >
            <ZipChips id="zips-draft" name={fields.zips.name} defaultValue={zips} />
          </SettingsField>
          <SettingsField
            id={fields['prospection-validity'].id}
            label={m.settings_territories_prospection_validity_label()}
            error={fields['prospection-validity'].errors?.[0]}
          >
            <DurationInput
              id={fields['prospection-validity'].id}
              name={fields['prospection-validity'].name}
              label={m.settings_territories_prospection_validity_label()}
              defaultValue={prospectionValidity}
              unit="months"
              max={120}
              error={fields['prospection-validity'].errors?.[0]}
            />
          </SettingsField>
        </FormSection>

        <TerritoryDisplaySection {...loaderData} />
      </SettingsForm>
    </div>
  )
}

export async function action({ request, context }: Route.ActionArgs) {
  const permissions = context.get(permissionsContext)
  const currentUser = context.get(currentAccountContext)
  if (!permissions.has(Permission.CanConfigureTerritorySettings)) throw redirect('/')

  const submission = parseWithZod(await request.formData(), { schema: territorySettingsSchema })
  if (submission.status !== 'success') return data(submission.reply(), { status: 400 })
  const value = submission.value

  // Authoritative, env-aware host/port allowlist check on the write path. The
  // schema only guarantees the value is empty or a syntactically valid https URL.
  const banoUrlError = banoUrlWriteError(value['bano-url'])
  if (banoUrlError) {
    return data(submission.reply({ fieldErrors: { 'bano-url': [banoUrlError] } }), { status: 400 })
  }

  const save = (db: TransactionClient, congregationId: number) =>
    updateTerritorySettings(db, congregationId, currentUser.id, {
      zips: parseZips(value.zips),
      banoUrl: value['bano-url'],
      prospectionValidity: value['prospection-validity'],
      mapTabActive: value['map-tab-active'],
      zoneListActive: value['zone-list-active'],
      zoneCardListActive: value['zone-card-list-active'],
      pmrActive: value['pmr-active'],
    })
  await withScopeFromContext(context, save)

  return redirectWithToast(request, '/settings/territories', m.settings_saved())
}

export { RouteErrorBoundary as ErrorBoundary } from '~/shared/ui/RouteErrorBoundary'
