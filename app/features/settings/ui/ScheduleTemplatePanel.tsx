import { Callout, SidePanel } from '@unitae/ui'
import { ChevronLeft, MoreHorizontal } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useFetcher } from 'react-router'
import {
  InlineDeleteDialog,
  PART_FORM_ID,
  type PartEditor,
  partEditorCopy,
  SERVICE_FORM_ID,
  serviceEditorCopy,
} from '~/features/events'
import { partsInListOrder } from '~/features/settings/model/schedule-template-list'
import type { ScheduleTemplateView } from '~/features/settings/model/schedule-template-view'
import { ScheduleTemplateDeleteMenu } from '~/features/settings/ui/ScheduleTemplateDeleteMenu'
import { ScheduleTemplateForm } from '~/features/settings/ui/ScheduleTemplateForm'
import { ScheduleTemplateItemEditor } from '~/features/settings/ui/ScheduleTemplateItemEditor'
import { itemMark, ScheduleTemplateItemList } from '~/features/settings/ui/ScheduleTemplateItemList'
import { ScheduleTemplateSummary } from '~/features/settings/ui/ScheduleTemplateSummary'
import { type TemplateRoom, TemplateRooms } from '~/features/settings/ui/TemplateRooms'
import type { OpenItem } from '~/features/settings/ui/use-schedule-template-page'
import * as m from '~/i18n/paraglide/messages'
import type { RoleOption } from '~/shared/types/role'
import { Button } from '~/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/shared/ui/dropdown-menu'
import { useFormChanges } from '~/shared/ui/hooks/use-form-changes'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '~/shared/ui/sheet'
import { cn } from '~/shared/utils/utils'
import { useOnSettled } from './use-on-settled'
import { useTemplateReorder } from './use-template-reorder'

const FORM_ID = 'schedule-template-form'

/** A schedule template's items as its panel shows and edits them (getScheduleTemplateItems, serialised). */
export interface PanelItems {
  kindId: number | null
  parts: (React.ComponentProps<typeof PartEditor>['part'] & {
    /** The old row's id, or -templateItemId for an item with none: what the forms post as `partId`. */
    id: number
    /** The item it is: what the forms post as `templateItemId` (plan 9c, round 4). */
    templateItemId: number
    allowedSpeakerRoleIds: number[]
    allowedReaderRoleIds: number[]
    roomIds: number[]
  })[]
  services: {
    /** The old row's id, or -templateItemId for an item with none: what the forms post as `roleId`. */
    id: number
    templateItemId: number
    name: string
    key: string
    allowedRoleIds: number[]
    allowsGroup: boolean
    allowsText: boolean
  }[]
  roles: RoleOption[]
  presets: React.ComponentProps<typeof PartEditor>['presets']
  sectionSuggestions: string[]
  /** A programme template's rooms, the main room first; none for a duties one. */
  rooms: TemplateRoom[]
}

/**
 * One schedule template in the side panel (docked from 1280 px, a sheet below), on two levels: its name, responsible
 * and items, then one item's form in the same panel (design round A, « TourA-Modeles-Programme » and « -Partie »).
 * The list applies at once; the name and responsible save from a footer shown once one of them changed; the item's
 * form saves with its own. The panel stays mounted from one level to the other, so focus follows the level.
 */
export function ScheduleTemplatePanel({
  template,
  roles,
  items,
  item,
  docked,
  errors,
  fetcher,
  onClose,
  onOpenItem,
  onWalkItem,
  onBack,
  onLeaveItem,
  onDirtyChange,
}: {
  template: ScheduleTemplateView
  roles: { id: number; label: string }[]
  items: PanelItems | null
  item: OpenItem | null
  docked: boolean
  errors: string[] | undefined
  fetcher: ReturnType<typeof useFetcher>
  onClose: () => void
  onOpenItem: (item: OpenItem) => void
  /** « 4 sur 16 »: the previous or next part, in place of the one open. */
  onWalkItem: (item: OpenItem) => void
  onBack: () => void
  onLeaveItem: () => void
  onDirtyChange: (dirty: boolean) => void
}) {
  const fields = useFormChanges()
  const itemForm = useFormChanges()
  // One fetcher per item: a refusal stays with the item it answers.
  const mark = item == null ? null : item.id == null ? `new-${item.kind}` : itemMark(item.kind, item.id)
  const itemFetcher = useFetcher({ key: `schedule-template-${template.id}-${mark ?? 'none'}` })
  // The delete's settles once its item is gone from the data: its key must not follow the item.
  const deleteFetcher = useFetcher({ key: `schedule-template-${template.id}-delete` })
  const order = useTemplateReorder({
    templateId: template.id,
    of: template.kind === 'duty' ? 'services' : 'parts',
    parts: items?.parts ?? [],
    services: items?.services ?? [],
    enabled: items != null,
    docked,
  })
  const [version, setVersion] = useState(0)
  // A phone's name and responsible form, opened from the read view.
  const [editingFields, setEditingFields] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // The item the last delete was for: its refusal shows on that item only, not on the next one opened.
  const [deletedMark, setDeletedMark] = useState<string | null>(null)
  // Leaves once the save has settled, its reload included: leaving earlier lets that navigation drop the reload.
  useOnSettled(itemFetcher, onLeaveItem)
  useOnSettled(deleteFetcher, onLeaveItem)
  // Saved: the form starts again from what is stored, and its footer goes.
  // On a phone, the read view comes back.
  useOnSettled(fetcher, () => {
    setVersion(current => current + 1)
    setEditingFields(false)
  })
  const refusal = replyMessages(itemFetcher) ?? (deletedMark === mark ? replyMessages(deleteFetcher) : null)

  const part = item?.kind === 'part' && item.id != null ? items?.parts.find(each => each.id === item.id) : undefined
  const service =
    item?.kind === 'service' && item.id != null ? items?.services.find(each => each.id === item.id) : undefined
  const dirty = item == null ? fields.changes > 0 : itemForm.changes > 0
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])
  // Closed with changes discarded: the page has nothing unsaved any more.
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  // The row the item was opened from gets focus back: read on the way back, its list renders anew. A new item has no
  // row yet: focus then stays with the panel.
  const left = useRef<string | null>(null)
  if (item != null) left.current = item.id == null ? null : itemMark(item.kind, item.id)
  // The sheet has no focus rule of its own between levels: back at the first, its row takes it.
  const wasOpen = useRef(item != null)
  useEffect(() => {
    if (wasOpen.current && item == null && !docked) requestAnimationFrame(() => rowOf(left.current)?.focus())
    wasOpen.current = item != null
  }, [item, docked])

  // How many schedules were made from it; nothing while none is (user, 2026-11-26).
  const description =
    template.schedules === 0 ? undefined : m.settings_schedule_templates_used({ count: template.schedules })
  const copy =
    item?.kind === 'service'
      ? serviceEditorCopy('template', item.id != null)
      : partEditorCopy('template', item?.id != null)
  const title =
    item == null ? template.title : item.kind === 'part' ? (part?.name ?? copy.title) : (service?.name ?? copy.title)

  const levelOne = (
    <div className="flex flex-col gap-6">
      {/* On a phone the name and responsible read first, their form a tap away; changes or a refusal keep it open. */}
      {!docked && !editingFields && fields.changes === 0 && errors == null ? (
        <ScheduleTemplateSummary
          template={template}
          onEdit={() => {
            setEditingFields(true)
            // The button goes with the read view: focus goes to the name.
            requestAnimationFrame(() =>
              document.querySelector<HTMLInputElement>('[data-schedule-template-sheet] input[name="name"]')?.focus(),
            )
          }}
        />
      ) : (
        <ScheduleTemplateForm
          key={`${template.id}-${version}`}
          template={template}
          roles={roles}
          errors={errors}
          fetcher={fetcher as never}
          id={FORM_ID}
          formRef={fields.ref}
        />
      )}
      {template.kind !== 'duty' && items != null && <TemplateRooms rooms={items.rooms} />}
      {/* Every template's items are its own, a kind using it or not (6a-1c-2). */}
      {items != null && (
        <ScheduleTemplateItemList
          kind={template.kind === 'duty' ? 'service' : 'part'}
          parts={order.parts}
          services={order.services}
          roles={items.roles}
          presets={items.presets}
          onOpen={(kind, id) => onOpenItem({ kind, id })}
          onAdd={(kind, draft) => onOpenItem({ kind, id: null, draft })}
          controls={order.controls}
          onReorder={order.toggle}
          announcement={order.announcement}
          refusal={order.refusal}
        />
      )}
    </div>
  )
  const itemEditor =
    item == null || items == null ? null : (
      <ScheduleTemplateItemEditor
        item={item}
        items={items}
        part={part}
        service={service}
        itemFetcher={itemFetcher}
        formRef={itemForm.ref}
      />
    )
  const levelTwo = (
    <div className="flex flex-col gap-4">
      {refusal != null && (
        <Callout tone="danger" role="alert">
          {refusal}
        </Callout>
      )}
      {itemEditor}
    </div>
  )

  const footer: ReactNode =
    item != null ? (
      <>
        {/* On a phone the part's « Supprimer » is in its footer (« TourA-Modeles-Mobile-Partie »), not in a menu. */}
        {!docked && item.id != null && (
          <Button type="button" variant="ghost" className="mr-auto text-danger-text" onClick={() => setDeleting(true)}>
            {m.common_delete()}
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onBack}>
          {m.common_cancel()}
        </Button>
        <SubmitButton
          form={item.kind === 'part' ? PART_FORM_ID : SERVICE_FORM_ID}
          disabled={itemFetcher.state !== 'idle' || deleteFetcher.state !== 'idle'}
        >
          {/* A phone's footer also holds « Supprimer »: « Enregistrer » alone, as its board, so the three fit. */}
          {!docked
            ? m.common_save()
            : item.kind === 'part'
              ? m.settings_schedule_templates_save_part()
              : m.settings_schedule_templates_save_service()}
        </SubmitButton>
      </>
    ) : fields.changes > 0 ? (
      <>
        <Button type="button" variant="ghost" onClick={() => setVersion(current => current + 1)}>
          {m.common_cancel()}
        </Button>
        <SubmitButton form={FORM_ID} disabled={fetcher.state !== 'idle'}>
          {m.common_save()}
        </SubmitButton>
      </>
    ) : undefined
  const actions =
    item?.id != null ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={m.common_more_actions()}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
            {m.common_delete()}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : item == null ? (
      <ScheduleTemplateDeleteMenu template={template} onDeleted={onClose} />
    ) : undefined
  const back = { label: template.title, onClick: onBack, returnFocus: () => rowOf(left.current) }
  // « 4 sur 16 »: an existing part among the parts as the list shows them.
  const listed = items == null ? [] : partsInListOrder(items.parts)
  const position = item?.kind === 'part' && item.id != null ? listed.findIndex(each => each.id === item.id) : -1
  // Not while a save or a delete is in flight: its settling would leave the part walked to.
  const busy = itemFetcher.state !== 'idle' || deleteFetcher.state !== 'idle'
  const walkTo = (index: number) => {
    const target = listed[index]
    return target == null || busy ? undefined : () => onWalkItem({ kind: 'part', id: target.id })
  }
  const walk =
    position < 0
      ? undefined
      : {
          position: m.common_walk_position({ position: position + 1, total: listed.length }),
          previousLabel: m.programs_panel_previous_part(),
          nextLabel: m.programs_panel_next_part(),
          onPrevious: walkTo(position - 1),
          onNext: walkTo(position + 1),
        }

  function confirmDelete() {
    if (item?.id == null) return
    const formData = new FormData()
    formData.set('intent', item.kind === 'part' ? 'delete-part' : 'delete-service-role')
    // The row the selection names, by its page id: its item, and its page id as the old row's (plan 9c, round 4).
    const rows: { id: number; templateItemId: number }[] = (item.kind === 'part' ? items?.parts : items?.services) ?? []
    const row = rows.find(each => each.id === item.id)
    if (row == null) {
      setDeleting(false)
      return
    }
    formData.set('templateItemId', String(row.templateItemId))
    formData.set(item.kind === 'part' ? 'partId' : 'roleId', String(row.id))
    deleteFetcher.submit(formData, { method: 'post' })
    setDeletedMark(mark)
    setDeleting(false)
  }

  return (
    <>
      {docked ? (
        <SidePanel
          title={title}
          description={item == null ? description : undefined}
          closeLabel={m.common_close()}
          onClose={onClose}
          back={item == null ? undefined : back}
          actions={actions}
          walk={walk}
          footer={footer}
        >
          {item == null ? levelOne : levelTwo}
        </SidePanel>
      ) : (
        <Sheet open onOpenChange={next => !next && onClose()}>
          <SheetContent
            data-schedule-template-sheet=""
            // A part takes the whole screen on a phone, as the keyboard does.
            className={cn('sm:max-w-md', item != null && 'max-md:h-dvh max-md:rounded-none')}
            onEscapeKeyDown={event => {
              // A rename or a new section's name takes its own Escape (it hears it after this sheet does).
              if ((event.target as HTMLElement | null)?.closest('[data-own-escape]')) {
                event.preventDefault()
                return
              }
              if (item == null) return
              event.preventDefault()
              onBack()
            }}
          >
            <SheetHeader>
              {item != null && (
                <Button type="button" variant="ghost" size="sm" className="-ml-2 min-h-11 self-start" onClick={onBack}>
                  <ChevronLeft aria-hidden="true" />
                  {template.title}
                </Button>
              )}
              {/* Clear of the sheet's close button, which sits over the top right corner. */}
              <div className="flex items-center gap-2 pr-10">
                <SheetTitle className="flex-1">{title}</SheetTitle>
                {item == null && actions}
              </div>
              <SheetDescription>{item == null ? description : undefined}</SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto px-4 pb-4">{item == null ? levelOne : levelTwo}</div>
            {footer != null && (
              <SheetFooter className="flex-row flex-wrap justify-end border-border border-t">{footer}</SheetFooter>
            )}
          </SheetContent>
        </Sheet>
      )}
      <InlineDeleteDialog
        open={deleting}
        onOpenChange={next => !next && setDeleting(false)}
        itemName={title}
        onConfirm={confirmDelete}
        isDeleting={deleteFetcher.state !== 'idle'}
        returnFocus={openPanel}
      />
    </>
  )
}

/** The panel open beside the list, or its sheet under 1280 px: where focus goes back once a dialog over it closes. */
export function openPanel(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('aside[tabindex="-1"]') ??
    document.querySelector<HTMLElement>('[data-schedule-template-sheet]')
  )
}

function rowOf(mark: string | null): HTMLElement | null {
  return mark == null ? null : document.querySelector<HTMLElement>(`[data-item="${mark}"]`)
}

/** What a refused item save says: the form's errors (a conform reply) or the page's refusal. */
function replyMessages(fetcher: Pick<ReturnType<typeof useFetcher>, 'state' | 'data'>): string | null {
  if (fetcher.state !== 'idle' || fetcher.data == null) return null
  const data = fetcher.data as { ok?: boolean; errors?: string[]; error?: Record<string, string[] | null> }
  if (data.ok === true) return null
  const messages = [...(data.errors ?? []), ...Object.values(data.error ?? {}).flatMap(each => each ?? [])]
  return messages.length > 0 ? messages.join(' ') : null
}
