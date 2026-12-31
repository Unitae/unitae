import { Callout, SegmentedControl } from '@unitae/ui'
import { type ReactNode, type Ref, useId, useState } from 'react'
import type { FetcherWithComponents } from 'react-router'
import {
  type TypeUse,
  territoriesOf,
  typeLetterLine,
  typeModeLines,
  typeSourceLine,
} from '~/features/settings/model/territory-type-lines'
import { NAME_LENGTH } from '~/features/settings/schemas/territory-type.schema'
import { DurationInput } from '~/features/settings/ui/DurationInput'
import { SettingsField } from '~/features/settings/ui/SettingsField'
import { TerritoryKindKey } from '~/features/territories'
import * as m from '~/i18n/paraglide/messages'
import type { RoleOption } from '~/shared/types/role'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { RoleChips } from '~/shared/ui/RoleChips'
import { SettingRow } from '~/shared/ui/SettingRow'
import { Switch } from '~/shared/ui/switch'
import { modeLabel } from './TerritoryTypeTable'

type Mode = 'Entrance' | 'Zone'

/** A type as the panel edits it. */
export interface EditedType extends TypeUse {
  key: string
  name: string
  letter: string
  isBuiltIn: boolean
  mode: Mode
  days: number
  isSurveyed: boolean
  /** What the survey calls its entrance; empty when it has none. */
  entrance: string
  allowedRoleIds: number[]
}

const NEW_TYPE: EditedType = {
  key: '',
  name: '',
  letter: '',
  isBuiltIn: false,
  mode: 'Entrance',
  days: 120,
  isSurveyed: false,
  entrance: '',
  allowedRoleIds: [],
  zones: { drawn: 0, missing: 0 },
  out: 0,
  surveyed: 0,
}

/** Refusals, by the field they are about; `''` for the whole form. */
export type TypeErrors = Partial<Record<string, string[] | null>>

interface TerritoryTypeFormProps {
  /** Null while creating one. */
  type: EditedType | null
  roles: RoleOption[]
  /** Without a base map no zone can be drawn: a type made by entrance is then offered no other way. */
  hasMapTiles: boolean
  phoneActive: boolean
  errors: TypeErrors
  fetcher: Pick<FetcherWithComponents<unknown>, 'Form'>
  id: string
  formRef?: Ref<HTMLFormElement>
}

/**
 * One territory type: its name and letter, how its territories are made, its entrance in the building survey, how long
 * they are out, and for whom. A built-in type only has what a congregation decides, and the Phone one its switch.
 */
export function TerritoryTypeForm(props: TerritoryTypeFormProps) {
  const { type: saved, roles, hasMapTiles, errors, fetcher, id, formRef } = props
  const type = saved ?? NEW_TYPE
  const [mode, setMode] = useState<Mode>(type.mode)
  const [survey, setSurvey] = useState(type.isSurveyed)
  const [chosen, setChosen] = useState(type.allowedRoleIds)
  const modeId = useId()
  const rolesId = useId()
  const surveyed = type.isBuiltIn || mode === 'Entrance' || survey || type.surveyed > 0
  const lines = typeModeLines(saved?.mode ?? null, mode, type, {
    before: type.isBuiltIn || type.isSurveyed,
    now: surveyed,
  })

  return (
    <fetcher.Form id={id} ref={formRef} method="post" className="flex flex-col gap-5">
      <input type="hidden" name="intent" value={saved == null ? 'create' : 'update'} />
      <input type="hidden" name="key" value={type.key} />
      <input type="hidden" name="mode" value={mode} />
      {errors['']?.map(error => (
        <Callout key={error} tone="danger" role="alert" title={error} />
      ))}

      {type.key === TerritoryKindKey.Phone && <PhoneSwitch active={props.phoneActive} />}
      {type.isBuiltIn ? (
        <p className="text-faint text-sm">{typeLetterLine(type.letter, { territories: 0, isNew: false })}</p>
      ) : (
        <NameAndLetter type={type} isNew={saved == null} errors={errors} />
      )}

      <Block>
        <span id={modeId} className="font-medium text-sm">
          {m.settings_territory_types_mode_label()}
        </span>
        {hasMapTiles || type.mode === 'Zone' ? (
          <SegmentedControl
            aria-labelledby={modeId}
            aria-label={m.settings_territory_types_mode_label()}
            value={mode}
            onValueChange={setMode}
            className="self-start"
            options={[
              { value: 'Entrance', label: modeLabel('Entrance') },
              { value: 'Zone', label: modeLabel('Zone') },
            ]}
          />
        ) : (
          <span className="text-sm">{modeLabel('Entrance')}</span>
        )}
        <div aria-live="polite" className="flex flex-col gap-1 text-faint text-sm">
          {lines.map(line => (
            <p key={line}>{line}</p>
          ))}
          {!hasMapTiles && <p>{m.settings_territories_kind_mode_no_map()}</p>}
        </div>
      </Block>

      <Divided>
        {type.isBuiltIn ? (
          <Block>
            <span className="font-medium text-sm">{m.settings_territory_types_source_title()}</span>
            <p className="text-faint text-sm">{typeSourceLine(type.key)}</p>
          </Block>
        ) : (
          <>
            {mode === 'Zone' && <SurveySwitch type={type} on={surveyed} onChange={setSurvey} />}
            {surveyed && (
              <SettingsField
                id={`${id}-entrance`}
                label={m.settings_territory_types_entrance_label()}
                hint={m.settings_territory_types_entrance_hint()}
                error={errors['entrance-name']?.[0]}
              >
                <Input
                  id={`${id}-entrance`}
                  name="entrance-name"
                  defaultValue={type.entrance}
                  maxLength={NAME_LENGTH}
                  placeholder={m.settings_territory_types_entrance_placeholder()}
                  {...invalid(`${id}-entrance`, errors['entrance-name'])}
                />
              </SettingsField>
            )}
          </>
        )}
      </Divided>

      <Divided>
        <SettingsField
          id={`${id}-duration`}
          label={m.settings_territory_types_duration_label()}
          error={errors.duration?.[0]}
        >
          <DurationInput
            id={`${id}-duration`}
            name="duration"
            label={m.settings_territory_types_duration_label()}
            defaultValue={type.days}
            unit="days"
            max={365}
            error={errors.duration?.[0]}
          />
        </SettingsField>
        <Block>
          <span id={rolesId} className="font-medium text-sm">
            {m.settings_territory_types_roles_label()}
          </span>
          <RoleChips
            roles={roles}
            selectedIds={chosen}
            onChange={setChosen}
            name="roles"
            defaultLabel={m.settings_territories_kind_roles_default()}
            labelledBy={rolesId}
          />
          <p className="text-faint text-sm">{rolesHint(chosen.length)}</p>
        </Block>
      </Divided>
    </fetcher.Form>
  )
}

/** A switch in the panel's column rather than in a panel of its own. */
const ROW = 'items-start border-t-0 p-0'

const Block = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-2">{children}</div>

const Divided = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-5 border-border border-t pt-5">{children}</div>
)

function rolesHint(chosen: number): string {
  if (chosen === 0) return m.settings_territory_types_roles_hint_none()
  return chosen === 1 ? m.settings_territory_types_roles_hint_one() : m.settings_territory_types_roles_hint_many()
}

const invalid = (id: string, errors: string[] | null | undefined) =>
  errors?.length ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {}

function PhoneSwitch({ active }: { active: boolean }) {
  const id = useId()
  return (
    <SettingRow
      htmlFor={id}
      className={ROW}
      title={m.settings_territory_types_phone_label()}
      description={m.settings_territory_types_phone_description()}
    >
      <Switch id={id} name="phone-active" defaultChecked={active} />
    </SettingRow>
  )
}

/** A type made by zone may have an entrance to survey. While buildings have one, it stays. */
function SurveySwitch({ type, on, onChange }: { type: EditedType; on: boolean; onChange: (on: boolean) => void }) {
  const id = useId()
  const kept = type.surveyed > 0
  const description = kept
    ? m.settings_territory_types_survey_kept({ count: type.surveyed, entrance: type.entrance })
    : on
      ? m.settings_territory_types_survey_on()
      : m.settings_territory_types_survey_off()
  return (
    <SettingRow
      htmlFor={id}
      className={ROW}
      title={m.settings_territory_types_survey_label()}
      description={description}
    >
      {/* A switch that is off, or that can't be turned, posts nothing. */}
      {kept && <input type="hidden" name="survey" value="on" />}
      <Switch id={id} name={kept ? undefined : 'survey'} checked={on} onCheckedChange={onChange} disabled={kept} />
    </SettingRow>
  )
}

function NameAndLetter({ type, isNew, errors }: { type: EditedType; isNew: boolean; errors: TypeErrors }) {
  const [letter, setLetter] = useState(type.letter)
  const id = useId()
  const territories = territoriesOf(type)
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[minmax(0,1fr)_5.75rem] gap-3">
        <Label htmlFor={`${id}-name`}>{m.settings_territory_types_name_label()}</Label>
        <Label htmlFor={`${id}-letter`}>{m.settings_territory_types_letter_label()}</Label>
        <Input
          id={`${id}-name`}
          name="name"
          defaultValue={type.name}
          required
          maxLength={NAME_LENGTH}
          placeholder={m.settings_territory_types_name_placeholder()}
          {...invalid(`${id}-name`, errors.name)}
        />
        <Input
          id={`${id}-letter`}
          name="letter"
          value={letter}
          onChange={event => setLetter(event.target.value.toUpperCase())}
          required
          readOnly={territories > 0}
          maxLength={2}
          autoCapitalize="characters"
          autoComplete="off"
          className={territories > 0 ? 'bg-subtle text-faint' : undefined}
          aria-describedby={errors.letter?.length ? `${id}-letter-error` : `${id}-letter-hint`}
          aria-invalid={errors.letter?.length ? true : undefined}
        />
      </div>
      {(['name', 'letter'] as const).map(
        field =>
          errors[field]?.length && (
            <p key={field} id={`${id}-${field}-error`} className="text-destructive text-xs">
              {errors[field][0]}
            </p>
          ),
      )}
      <p id={`${id}-letter-hint`} className="text-faint text-sm">
        {typeLetterLine(letter, { territories, isNew })}
      </p>
    </div>
  )
}
