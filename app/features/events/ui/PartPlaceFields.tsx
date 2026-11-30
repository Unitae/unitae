import { useId, useState } from 'react'
import {
  type PartPlaces,
  placeChoices,
  type RoomHolder,
  roomLabel,
  roomsAfterWhere,
} from '~/features/events/model/part-places'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Checkbox } from '~/shared/ui/checkbox'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { RadioGroup, RadioGroupItem } from '~/shared/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'

export type { PartPlaces }

// Radix refuses an empty item value: « none » stands for no section.
const NONE = '__none__'

/**
 * Where a part of a schedule template sits: its section, picked among what exists (sections are created from the
 * list), plus the one a new part was drafted in; and « Où », the rooms it is held in (design « TourA-Salles-Partie »):
 * the whole congregation, in the main room, or the same part at the same time in several rooms, the main room always
 * among them. Its order is not a field: the server places it.
 */
export function PartPlaceFields({
  places,
  section: initialSection,
  roomIds,
  order,
  meeting = false,
  holders,
}: {
  places: PartPlaces
  section: string
  /** The rooms it is held in; none for a new part (the main room). */
  roomIds: readonly number[]
  /** Its place in the order: kept while it stays in its section. */
  order: number | null
  /**
   * « Où » alone, on one meeting's part (design « TourA-Salles-Planning »): the meeting keeps its own section and order
   * fields, and may give itself a room the template does not have.
   */
  meeting?: boolean
  /** On a meeting, who holds each room, shown beside it (design « TourA-Salles-Planning »). */
  holders?: Record<number, RoomHolder[]>
}) {
  const id = useId()
  const [section, setSection] = useState(initialSection)
  const others = places.rooms.filter(room => !room.isMain)
  const [parallel, setParallel] = useState(others.some(room => roomIds.includes(room.id)))
  const [ticked, setTicked] = useState<number[]>(() => others.filter(room => roomIds.includes(room.id)).map(r => r.id))
  const { sections, order: sentOrder } = placeChoices(places, { section: initialSection, order }, section)
  const [added, setAdded] = useState<string[]>([])
  const held = roomsAfterWhere(places.rooms, parallel, ticked)
  const main = places.rooms.find(room => room.isMain)
  const newRooms = parallel ? added : []
  return (
    <>
      {!meeting && <input type="hidden" name="partSection" value={section} />}
      {!meeting && <input type="hidden" name="partOrder" value={sentOrder} />}
      <input type="hidden" name="partRoomsManaged" value="on" />
      {held.map(roomId => (
        <input key={roomId} type="hidden" name="partRooms" value={roomId} />
      ))}
      {newRooms.map(name => (
        <input key={name} type="hidden" name="partNewRooms" value={name} />
      ))}
      {!meeting && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="partSection">{m.programs_edit_part_section_label()}</Label>
          <Select
            value={section === '' ? NONE : section}
            onValueChange={value => setSection(value === NONE ? '' : value)}
          >
            <SelectTrigger id="partSection" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{m.programs_edit_part_section_none()}</SelectItem>
              {sections.map(name => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-faint text-xs">{m.programs_edit_part_section_pick_hint()}</p>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <span id={`${id}-where`} className="font-medium text-sm">
          {m.programs_edit_part_where_label()}
        </span>
        {others.length === 0 && !meeting ? (
          <>
            <p className="text-sm">{m.programs_edit_part_where_single()}</p>
            <p className="text-faint text-xs">{m.programs_edit_part_where_single_hint()}</p>
          </>
        ) : (
          <RadioGroup
            aria-labelledby={`${id}-where`}
            value={parallel ? 'parallel' : 'whole'}
            onValueChange={value => setParallel(value === 'parallel')}
            className="gap-0 rounded-md border border-border"
          >
            <WhereOption
              id={`${id}-whole`}
              value="whole"
              label={m.programs_edit_part_where_whole()}
              hint={m.programs_edit_part_where_whole_hint()}
            />
            <WhereOption
              id={`${id}-parallel`}
              value="parallel"
              label={m.programs_edit_part_where_parallel()}
              hint={m.programs_edit_part_where_parallel_hint()}
            >
              {parallel && (
                <ParallelRooms
                  id={id}
                  main={main}
                  others={others}
                  ticked={ticked}
                  onTick={(roomId, checked) =>
                    setTicked(current => (checked ? [...current, roomId] : current.filter(each => each !== roomId)))
                  }
                  held={held.length}
                  holders={holders}
                  newRoom={
                    meeting
                      ? {
                          added,
                          known: places.rooms.map(roomLabel),
                          onAdd: name => setAdded(current => [...current, name]),
                          onRemove: name => setAdded(current => current.filter(each => each !== name)),
                        }
                      : undefined
                  }
                />
              )}
            </WhereOption>
          </RadioGroup>
        )}
      </div>
    </>
  )
}

function WhereOption({
  id,
  value,
  label,
  hint,
  children,
}: {
  id: string
  value: string
  label: string
  hint: string
  children?: React.ReactNode
}) {
  return (
    <div className="border-border border-b last:border-b-0">
      <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-sm">
        <RadioGroupItem id={id} value={value} className="mt-0.5" />
        <span className="flex flex-col gap-0.5">
          <span>{label}</span>
          <span className="text-faint text-xs">{hint}</span>
        </span>
      </label>
      {children}
    </div>
  )
}

/**
 * A room one meeting gives itself, named in « Où » (decided 2026-11-28): ticked for this part as soon as it is added,
 * made when the part is saved. A name the meeting has already ticks nothing new.
 */
function NewRoom({
  added,
  known,
  onAdd,
  onRemove,
}: {
  added: readonly string[]
  known: readonly string[]
  onAdd: (name: string) => void
  onRemove: (name: string) => void
}) {
  const id = useId()
  const [name, setName] = useState('')
  const add = () => {
    const trimmed = name.trim()
    if (trimmed === '' || known.includes(trimmed) || added.includes(trimmed)) return
    onAdd(trimmed)
    setName('')
  }
  return (
    <>
      {added.map(each => (
        <div key={each} className="flex min-h-11 items-center gap-2.5 text-sm sm:min-h-0">
          <Checkbox id={`${id}-${each}`} checked onCheckedChange={() => onRemove(each)} />
          <label htmlFor={`${id}-${each}`}>{each}</label>
        </div>
      ))}
      <div className="flex items-center gap-1.5">
        <Input
          aria-label={m.programs_edit_part_where_new_room_label()}
          placeholder={m.programs_edit_part_where_new_room()}
          value={name}
          maxLength={80}
          onChange={event => setName(event.target.value)}
          onKeyDown={event => {
            // Enter adds the room rather than saving the part.
            if (event.key !== 'Enter') return
            event.preventDefault()
            add()
          }}
          className="h-11 sm:h-8"
        />
        <Button type="button" size="sm" className="h-11 sm:h-8" onClick={add}>
          {m.settings_schedule_templates_room_add()}
        </Button>
      </div>
    </>
  )
}

/**
 * The rooms of « En même temps dans plusieurs salles »: the main room ticked and locked, the others to tick, and on a
 * meeting a room of its own to add. With no other room, the form will not save.
 */
function ParallelRooms({
  id,
  main,
  others,
  ticked,
  onTick,
  held,
  holders,
  newRoom,
}: {
  id: string
  holders?: Record<number, RoomHolder[]>
  main: PartPlaces['rooms'][number] | undefined
  others: PartPlaces['rooms']
  ticked: readonly number[]
  onTick: (roomId: number, checked: boolean) => void
  held: number
  newRoom?: Parameters<typeof NewRoom>[0]
}) {
  const none = ticked.length === 0 && (newRoom?.added.length ?? 0) === 0
  return (
    <fieldset
      aria-label={m.settings_schedule_templates_rooms_title()}
      className="m-0 flex min-w-0 flex-col gap-2 border-0 pt-1 pr-3 pb-3 pl-[38px]"
    >
      {main != null && (
        // 44 px rows on a phone, as every control there.
        <div className="flex min-h-11 items-center gap-2.5 text-sm sm:min-h-0">
          <Checkbox id={`${id}-room-${main.id}`} checked disabled />
          <label htmlFor={`${id}-room-${main.id}`}>
            {roomLabel(main)} <span className="text-faint text-xs">{m.programs_edit_part_where_always()}</span>
          </label>
        </div>
      )}
      {others.map(room => (
        <div key={room.id} className="flex min-h-11 items-center gap-2.5 text-sm sm:min-h-0">
          <Checkbox
            data-room-checkbox=""
            id={`${id}-room-${room.id}`}
            checked={ticked.includes(room.id)}
            onCheckedChange={checked => onTick(room.id, checked === true)}
          />
          <label htmlFor={`${id}-room-${room.id}`}>
            {roomLabel(room)}
            {(holders?.[room.id]?.length ?? 0) > 0 && (
              <span className="text-faint text-xs"> {holders?.[room.id]?.map(each => each.name).join(', ')}</span>
            )}
          </label>
        </div>
      ))}
      {newRoom != null && <NewRoom {...newRoom} />}
      {none ? (
        <>
          {/* Read by the form: it will not save « plusieurs salles » with no other room. */}
          <input type="hidden" name="partRoomsMissing" value="on" />
          <p role="alert" className="text-danger-text text-xs">
            {m.programs_edit_part_where_pick_room()}
          </p>
        </>
      ) : (
        newRoom == null && (
          <p className="text-faint text-xs">{m.programs_edit_part_where_count({ count: String(held) })}</p>
        )
      )}
    </fieldset>
  )
}
