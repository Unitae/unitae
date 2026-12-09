import { useState } from 'react'
import type { useFetcher } from 'react-router'
import { resolvePartCapability } from '~/features/events/model/part-capability'
import {
  heldRoomsBody,
  type MeetingPartPlace,
  type PartRoom,
  roomsTakenAway,
} from '~/features/events/model/part-places'
import { NO_PRESET_VALUE } from '~/features/events/schemas/program-edit.schema'
import { EditorGroup, Field, PartReaderGroup, PartSpeakerGroup } from '~/features/events/ui/PartEditorPeople'
import { PartPlaceFields, type PartPlaces } from '~/features/events/ui/PartPlaceFields'
import { PartPresetSummary } from '~/features/events/ui/PartPresetSummary'
import { RoomRemovalDialog } from '~/features/events/ui/RoomRemovalDialog'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import type { RoleOption } from '~/shared/types/role'
import { Combobox } from '~/shared/ui/Combobox'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { cn } from '~/shared/utils/utils'

export type PartData = {
  /** The item's id: the template editor posts it as `templateItemId`, the event's as `partItemId`. */
  id?: number
  name: string
  section: string
  track: string
  trackOrder?: number | null
  order: number
  durationMin: number | null
  allowExternalSpeaker?: boolean
  speakerLabel?: string | null
  readerLabel?: string | null
  // Required, not optional: a caller that omitted it would silently render
  // "no kind" for a part that has one, and nothing would flag it.
  presetId: number | null
  allowedSpeakerRoleIds: number[]
  allowedReaderRoleIds: number[]
  /** A schedule template part's rooms (« Où »). */
  roomIds?: number[]
  /** A meeting part held in several rooms: its « Salle » and order are its rooms', not edited here. */
  inRooms?: boolean
  /** A meeting part's rooms and who holds them; an older meeting's copy keeps its « Salle » field. */
  place?: MeetingPartPlace | null
}

export type PartPresetOption = {
  id: number
  name: string
  speakerLabel: string | null
  readerLabel: string | null
  hasReaderSlot: boolean
  allowExternalSpeaker: boolean
  hasShareMessage: boolean
}

export type PartEditorMode = 'event' | 'template'

export interface PartEditorProps {
  part: PartData | null
  mode: PartEditorMode
  fetcher: ReturnType<typeof useFetcher>
  defaultOrder: number
  roles: RoleOption[]
  presets: PartPresetOption[]
  sectionSuggestions: string[]
  trackSuggestions: string[]
  /** A schedule template's sections and halls: the place is picked among them, and the order is not a field. */
  places?: PartPlaces
  /** A meeting's rooms, for « Où » on its parts, and whether its programme is published (who a change frees is told). */
  meetingRooms?: { rooms: PartRoom[]; published: boolean }
  /** Receives the form element, e.g. to count its changes. */
  formRef?: (form: HTMLFormElement | null) => void
  className?: string
}

/** The id of the part form, for a submit button placed outside it (a panel's or a sheet's footer). */
export const PART_FORM_ID = 'part-edit-form'

/** The title and the scope line of the part editor, wherever it is shown. */
export function partEditorCopy(mode: PartEditorMode, isEditing: boolean) {
  const title = !isEditing
    ? m.programs_edit_part_sheet_title_new()
    : mode === 'template'
      ? m.programs_edit_part_section_template()
      : m.programs_edit_part_section_event()
  const description = mode === 'template' ? m.programs_edit_part_scope_template() : m.programs_edit_part_scope_event()
  return { title, description }
}

/**
 * What a part's save asks before it takes the part out of rooms (design « TourA-Salles-Partie »), or nothing. On a
 * meeting (`meeting`), only rooms someone holds ask, naming them, and saying they are told on a published schedule
 * (decided 2026-11-28); a template part always asks. Named as the form has it now: a part renamed in the same edit.
 */
function roomsToConfirm(
  part: PartData,
  rooms: readonly PartRoom[],
  sent: FormData,
  meeting: PartEditorProps['meetingRooms'],
): { rooms: PartRoom[]; name: string; body?: string } | null {
  const after = sent.getAll('partRooms').map(Number)
  const left = roomsTakenAway(rooms, (meeting != null ? part.place?.roomIds : part.roomIds) ?? [], after)
  if (left.length === 0) return null
  const name = String(sent.get('partName') ?? part.name)
  if (meeting == null) return { rooms: left, name }
  const holders = left.flatMap(room => part.place?.holders[room.id] ?? [])
  const body = heldRoomsBody(holders, meeting.published, getLocale())
  return body == null ? null : { rooms: left, name, body }
}

/**
 * The fields of a programme part, for an event or a template. Remount it (a `key`) to start again from `part`.
 * The chosen kind decides the labels, the second slot and the external-speaker rule; the allowed roles stay per
 * part, because two parts of the same kind can be done by different roles.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one form with mode-aware fields and kind-dependent groups
export function PartEditor({
  part,
  mode,
  fetcher,
  defaultOrder,
  roles,
  presets,
  sectionSuggestions,
  trackSuggestions,
  places,
  meetingRooms,
  formRef,
  className,
}: PartEditorProps) {
  // « Où » on a meeting's part (design « TourA-Salles-Planning »), new or created since ; never on an older copy.
  const where = mode === 'event' && meetingRooms != null && (part == null || part.place?.copy === false)
  const roomsPicked = places ?? (where && meetingRooms != null ? { sections: [], rooms: meetingRooms.rooms } : null)
  const [trackValue, setTrackValue] = useState(part?.track ?? '')
  const [presetValue, setPresetValue] = useState(part?.presetId ? String(part.presetId) : NO_PRESET_VALUE)
  // A save that takes the part out of rooms waits for « Retirer » (design « TourA-Salles-Partie »).
  const [takenAway, setTakenAway] = useState<{
    rooms: PartRoom[]
    form: HTMLFormElement
    name: string
    body?: string
  } | null>(null)

  // Resolved here so the form reacts as soon as the kind changes, instead of looking inert until save.
  const selectedPreset = presets.find(preset => String(preset.id) === presetValue) ?? null
  const capability = resolvePartCapability(
    {
      speakerLabel: part?.speakerLabel,
      readerLabel: part?.readerLabel,
      allowExternalSpeaker: part?.allowExternalSpeaker,
    },
    selectedPreset,
  )

  const intent = mode === 'template' ? 'upsert-part' : part != null ? 'update-part' : 'add-part'
  const defaultChipLabel = m.programs_edit_publisher_default_chip()

  return (
    <fetcher.Form
      id={PART_FORM_ID}
      ref={formRef}
      method="post"
      className={cn('flex flex-col gap-4', className)}
      onSubmit={event => {
        if (roomsPicked == null) return
        const sent = new FormData(event.currentTarget)
        // « En même temps dans plusieurs salles » with no other room ticked: nothing to save yet.
        if (sent.get('partRoomsMissing') != null) {
          event.preventDefault()
          event.currentTarget.querySelector<HTMLElement>('[data-room-checkbox]')?.focus()
          return
        }
        if (part?.id == null) return
        const asked = roomsToConfirm(part, roomsPicked.rooms, sent, where ? meetingRooms : undefined)
        if (asked == null) return
        event.preventDefault()
        setTakenAway({ ...asked, form: event.currentTarget })
      }}
    >
      <RoomRemovalDialog
        part={takenAway?.name ?? part?.name ?? ''}
        rooms={takenAway?.rooms ?? []}
        body={takenAway?.body}
        onCancel={() => setTakenAway(null)}
        onConfirm={() => {
          if (takenAway != null) fetcher.submit(takenAway.form, { method: 'post' })
          setTakenAway(null)
        }}
      />
      <input type="hidden" name="intent" value={intent} />
      {mode === 'template' && part?.id != null && <input type="hidden" name="templateItemId" value={part.id} />}
      {mode === 'event' && part?.id && <input type="hidden" name="partItemId" value={part.id} />}

      <EditorGroup title={m.programs_edit_group_identity()}>
        <Field>
          <Label htmlFor="partName">{m.programs_edit_part_name_label()}</Label>
          <Input id="partName" name="partName" defaultValue={part?.name ?? ''} required />
        </Field>
        <Field>
          <Label htmlFor="partPresetId">{m.programs_edit_part_preset_label()}</Label>
          <Select name="partPresetId" value={presetValue} onValueChange={setPresetValue}>
            <SelectTrigger id="partPresetId" className="w-full">
              <SelectValue placeholder={m.programs_edit_part_preset_none()} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PRESET_VALUE}>{m.programs_edit_part_preset_none()}</SelectItem>
              {presets.map(preset => (
                <SelectItem key={preset.id} value={String(preset.id)}>
                  {preset.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-faint text-xs">{m.programs_edit_part_preset_hint()}</p>
          {selectedPreset && <PartPresetSummary preset={selectedPreset} />}
        </Field>
        {places != null ? (
          <PartPlaceFields
            places={places}
            section={part?.section ?? ''}
            roomIds={part?.roomIds ?? []}
            order={part?.order ?? null}
          />
        ) : (
          // A template part's rooms are set on « Modèles de planning » only: the meeting type's page shows no room field.
          <div className={cn('grid gap-2.5', mode === 'event' && !part?.inRooms && 'grid-cols-2')}>
            <Field>
              <Label htmlFor="partSection">{m.programs_edit_part_section_label()}</Label>
              <Combobox
                id="partSection"
                name="partSection"
                defaultValue={part?.section ?? ''}
                suggestions={sectionSuggestions}
              />
            </Field>
            {mode === 'event' && !part?.inRooms && !where && (
              <Field>
                <Label htmlFor="partTrack">{m.programs_edit_part_track_label()}</Label>
                <Combobox
                  id="partTrack"
                  name="partTrack"
                  value={trackValue}
                  onValueChange={setTrackValue}
                  suggestions={trackSuggestions}
                />
              </Field>
            )}
          </div>
        )}
        {places == null && mode === 'event' && !part?.inRooms && !where && trackValue !== '' && (
          <Field>
            <Label htmlFor="partTrackOrder">{m.programs_edit_part_track_order_label()}</Label>
            <Input id="partTrackOrder" name="partTrackOrder" type="number" defaultValue={part?.trackOrder ?? ''} />
          </Field>
        )}
        {where && meetingRooms != null && (
          <PartPlaceFields
            places={{ sections: [], rooms: meetingRooms.rooms }}
            section={part?.section ?? ''}
            roomIds={part?.place?.roomIds ?? []}
            order={null}
            meeting
            holders={part?.place?.holders}
          />
        )}
      </EditorGroup>

      <EditorGroup title={m.programs_edit_group_programme()}>
        <div className="grid grid-cols-2 gap-2.5">
          {places == null && (
            <Field>
              <Label htmlFor="partOrder">{m.programs_edit_part_order_label()}</Label>
              <Input
                id="partOrder"
                name="partOrder"
                type="number"
                defaultValue={part?.order ?? defaultOrder}
                required
              />
            </Field>
          )}
          <Field>
            <Label htmlFor="partDuration">{m.programs_edit_part_duration_label()}</Label>
            <Input id="partDuration" name="partDuration" type="number" defaultValue={part?.durationMin ?? ''} />
          </Field>
        </div>
      </EditorGroup>

      <PartSpeakerGroup
        part={part}
        hasPreset={selectedPreset != null}
        capability={capability}
        roles={roles}
        defaultChipLabel={defaultChipLabel}
      />

      {/* Absent when the kind is done by one person, rather than offering a slot nobody can fill. */}
      {capability.hasReaderSlot && (
        <PartReaderGroup
          part={part}
          hasPreset={selectedPreset != null}
          capability={capability}
          roles={roles}
          defaultChipLabel={defaultChipLabel}
        />
      )}
    </fetcher.Form>
  )
}
