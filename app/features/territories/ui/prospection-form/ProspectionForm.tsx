import { Callout, FormSection } from '@unitae/ui'
import { ArrowRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Form } from 'react-router'
import type { DetailedBuilding } from '~/features/territories/model/detailed-building.type'
import { EntranceKind, type SurveyedKind, surveyedEntranceName } from '~/features/territories/model/entrance-kind.type'
import { countProspectionChanges } from '~/features/territories/model/prospection-changes'
import { uniqueTerritories } from '~/features/territories/model/unique-territories'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { FormSaveBar } from '~/shared/ui/FormSaveBar'
import { useFormChanges } from '~/shared/ui/hooks/use-form-changes'
import { useUnsavedChanges } from '~/shared/ui/hooks/use-unsaved-changes'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { UnsavedChangesDialog } from '~/shared/ui/UnsavedChangesDialog'
import { type AddableEntrance, AddEntranceSection, CommerceSection, OwnEntranceSection } from './EntranceSections'
import { ResidentialSection } from './ResidentialSection'
import type { StreetBuilding } from './SharedAccessField'

/** Opened from « À vérifier » or « Nouveaux »: where the building stands in that list and which one comes next. */
export interface SurveyWalk {
  /** The list's query string, carried to the next building. */
  from: string
  view: 'check' | 'new'
  position: number | null
  total: number
  nextId: number | null
}

interface ProspectionFormProps {
  building: DetailedBuilding
  /** Same-street buildings that may share the residential access, or `null` when the viewer may not link. */
  streetBuildings: StreetBuilding[] | null
  walk?: SurveyWalk | null
  /** The types of the congregation the survey asks for. */
  surveyed: SurveyedKind[]
  /** Why the last save was refused, with nothing saved. */
  refusal?: { message: string } | null
}

/** The prospection form, with its save bar and the leave-without-saving guard. */
export function ProspectionForm(props: ProspectionFormProps) {
  const { blocker, setDirty } = useUnsavedChanges()
  const [version, setVersion] = useState(0)
  return (
    <>
      <UnsavedChangesDialog blocker={blocker} />
      {/* A new starting point after « Annuler », and after a save brings back fresher data. */}
      <ProspectionFormBody
        key={`${version}-${String(props.building.updatedAt)}`}
        {...props}
        onDirtyChange={setDirty}
        onCancel={() => setVersion(current => current + 1)}
      />
    </>
  )
}

interface Entry {
  key: string
  /** The type of the congregation it is surveyed for; null for a business. */
  own: SurveyedKind | null
  entranceId?: number
}

let nextKey = 0

interface BodyProps extends ProspectionFormProps {
  onDirtyChange: (dirty: boolean) => void
  onCancel: () => void
}

function ProspectionFormBody(props: BodyProps) {
  const { building, streetBuildings, walk, surveyed, refusal, onDirtyChange, onCancel } = props
  const { ref, changes } = useFormChanges(countProspectionChanges)
  useEffect(() => onDirtyChange(changes > 0), [changes, onDirtyChange])
  // The save bar is at the bottom of a long page, the reason at its top. Each refusal is a new object.
  const refusalRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (refusal != null) refusalRef.current?.scrollIntoView({ block: 'start' })
  }, [refusal])

  // In id order: the server pairs the posted shops with the stored ones by position.
  const entrances = [...building.entrances].sort((a, b) => a.id - b.id)
  const residential = entrances.find(entrance => entrance.kind === EntranceKind.Residential)
  const [hasResidential, setHasResidential] = useState(residential != null)
  const [entries, setEntries] = useState<Entry[]>(() =>
    entrances
      .filter(entrance => entrance.kind !== EntranceKind.Residential)
      .map(entrance => ({ key: String(entrance.id), own: entrance.territoryKind, entranceId: entrance.id })),
  )

  // Several businesses, but one of anything else.
  const present = new Set(entries.map(({ own }) => own?.key))
  const addEntry = (own: SurveyedKind | null) => setEntries([...entries, { key: `new-${++nextKey}`, own }])
  const addable: AddableEntrance[] = [
    ...(hasResidential
      ? []
      : [{ value: 'residential', label: m.entrance_kind_residential(), add: () => setHasResidential(true) }]),
    { value: 'commerce', label: m.entrance_kind_commerce(), add: () => addEntry(null) },
    ...surveyed
      .filter(kind => !present.has(kind.key))
      .map(kind => ({ value: `own-${kind.key}`, label: surveyedEntranceName(kind), add: () => addEntry(kind) })),
  ]

  // The territories of this residential entrance. The buildings already sharing it are in them by definition.
  const territories = uniqueTerritories(residential ? [residential] : []).map(territory => territory.number)
  const sharing =
    streetBuildings == null
      ? null
      : {
          territories,
          linked: (residential?.buildings ?? [])
            .filter(({ id }) => id !== building.id)
            .map(({ id, number, street }) => ({ id, number, street, territories })),
          candidates: streetBuildings,
        }

  return (
    <Form method="post" ref={ref} className="flex flex-col pb-24">
      <div ref={refusalRef} className="scroll-mt-20">
        {refusal != null && <Callout tone="danger" role="alert" title={refusal.message} />}
      </div>
      <FormSection
        title={m.building_section_prospection_title()}
        description={m.building_section_prospection_description()}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="prospection-date">{m.prospection_edit_prospection_date_label()}</Label>
          <Input
            id="prospection-date"
            name="prospection-date"
            type="date"
            defaultValue={building.prospectionDate?.toLocaleDateString('en-CA') ?? ''}
          />
        </div>
      </FormSection>

      {hasResidential && (
        <ResidentialSection
          entrance={residential}
          figures={building.residentialData}
          sharing={sharing}
          onDelete={() => setHasResidential(false)}
        />
      )}

      {entries.map(entry =>
        entry.own == null ? (
          <CommerceSection
            key={entry.key}
            entryKey={entry.key}
            entrance={entrances.find(({ id }) => id === entry.entranceId)}
            onDelete={() => setEntries(entries.filter(({ key }) => key !== entry.key))}
          />
        ) : (
          <OwnEntranceSection
            key={entry.key}
            kind={entry.own}
            onDelete={() => setEntries(entries.filter(({ key }) => key !== entry.key))}
          />
        ),
      )}

      <AddEntranceSection options={addable} />
      {/* What this page knew of: a type made while it was open is not taken for one removed from the building. */}
      {surveyed.map(kind => (
        <input key={kind.key} type="hidden" name="own-kinds-shown" value={kind.key} />
      ))}

      {changes > 0 && (
        <FormSaveBar changes={changes}>
          {walk?.position != null && (
            <span className="text-faint text-sm tabular-nums max-sm:hidden">
              {(walk.view === 'check' ? m.prospection_walk_position_check : m.prospection_walk_position_new)({
                position: walk.position,
                total: walk.total,
              })}
            </span>
          )}
          <Button type="button" variant="ghost" onClick={onCancel}>
            {m.common_cancel()}
          </Button>
          <SubmitButton variant={walk?.nextId != null ? 'outline' : 'default'}>
            {m.prospection_edit_prospection_submit()}
          </SubmitButton>
          {walk?.nextId != null && (
            <>
              <input type="hidden" name="next" value={walk.nextId} />
              <input type="hidden" name="from" value={walk.from} />
              <SubmitButton name="intent" value="next">
                {m.prospection_save_and_next()}
                <ArrowRight aria-hidden="true" />
              </SubmitButton>
            </>
          )}
        </FormSaveBar>
      )}
    </Form>
  )
}
