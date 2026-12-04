import { Callout, SidePanel } from '@unitae/ui'
import { Copy, MoreHorizontal, Trash2 } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useFetcher } from 'react-router'
import type { KindHabit } from '~/features/events'
import type { TypePanelData } from '~/features/settings/server/type-panel.queries'
import { KindFields } from '~/features/settings/ui/KindFields'
import { TemplateInfoFields } from '~/features/settings/ui/TemplateInfoFields'
import { TemplateSchedules } from '~/features/settings/ui/TemplateSchedules'
import { TypeDeleteDialog } from '~/features/settings/ui/TypeDeleteDialog'
import { TypeRepetitions } from '~/features/settings/ui/TypeRepetitions'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/shared/ui/dropdown-menu'
import { useFormChanges } from '~/shared/ui/hooks/use-form-changes'
import { SubmitButton } from '~/shared/ui/SubmitButton'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '~/shared/ui/sheet'

const FORM_ID = 'type-panel-form'

/** What the list's action answers a refused intent: its message under `''`. */
type Answer = { error?: Record<string, string[]> }

interface TypePanelProps {
  type: TypePanelData
  /** A templates' manager: how it counts, who answers for it, duplicating and deleting it. A kind's own responsible
   * (D70) edits the rest of their kind. */
  manager: boolean
  /** When it takes place, as its repetitions say (D77), and whether the reader may see them (D56). */
  habit: KindHabit
  seesRepetitions: boolean
  docked: boolean
  onClose: () => void
  /** The type's fields hold changes not saved yet. */
  onDirtyChange: (dirty: boolean) => void
}

/**
 * One meeting type in the side panel of « Types d’évènement » (board TourA-Reglages-Types, 6b-2b): docked beside the
 * list from 1280 px, a sheet below. Its name, length, colour and attendance, saved from the footer once changed; its
 * repetitions, which hold its day and hours (D77); the schedule templates it uses; « Dupliquer » in its menu and « Supprimer le type » in its footer. A built-in type
 * takes its colour only.
 */
export function TypePanel(props: TypePanelProps) {
  const [version, setVersion] = useState(0)
  // A new starting point after « Annuler », and once a save brings the saved values back.
  const key = [
    props.type.id,
    version,
    JSON.stringify(props.type.template),
    JSON.stringify(props.type.audience?.value),
  ].join('|')
  return <TypePanelContent key={key} {...props} onCancel={() => setVersion(current => current + 1)} />
}

function TypePanelContent({
  type,
  manager,
  habit,
  seesRepetitions,
  docked,
  onClose,
  onDirtyChange,
  onCancel,
}: TypePanelProps & { onCancel: () => void }) {
  const infoFetcher = useFetcher<Answer>()
  const menuFetcher = useFetcher<Answer>()
  const { ref, changes } = useFormChanges()
  const [deleting, setDeleting] = useState(false)
  const deleteTrigger = useRef<HTMLButtonElement>(null)
  useEffect(() => onDirtyChange(changes > 0), [changes, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  const { template, builtIn, eventCount } = type
  // Why the save or the menu's action was refused (a responsible no longer allowed, the kind no longer
  // theirs): said, the fields kept as typed.
  const refusal = [infoFetcher, menuFetcher]
    .map(fetcher => (fetcher.state === 'idle' ? fetcher.data?.error?.['']?.join(' ') : undefined))
    .find(Boolean)
  const description = builtIn
    ? m.settings_template_built_in_subtitle()
    : eventCount > 0
      ? m.settings_template_page_used({ count: eventCount })
      : m.settings_template_page_subtitle()
  const intent = (name: string) => ({ intent: name, typeId: String(type.id) })

  const actions = manager && !builtIn && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={m.common_more_actions()}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-72">
        {/* The copy is made from what is saved: not while changes wait, which it would silently leave out. */}
        <DropdownMenuItem
          disabled={changes > 0}
          onSelect={() => menuFetcher.submit(intent('duplicate'), { method: 'post' })}
        >
          <Copy />
          {m.settings_template_duplicate()}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const footer = (
    <>
      {/* Only while nothing is being edited; the dialog says what goes, or why it cannot. */}
      {manager && !builtIn && changes === 0 && (
        <Button
          ref={deleteTrigger}
          variant="ghost"
          size="sm"
          className="mr-auto text-danger-text"
          onClick={() => setDeleting(true)}
        >
          <Trash2 />
          {m.settings_template_delete()}
        </Button>
      )}
      {changes > 0 && (
        <>
          <Button type="button" variant="ghost" onClick={onCancel}>
            {m.common_cancel()}
          </Button>
          <SubmitButton form={FORM_ID} disabled={infoFetcher.state !== 'idle'}>
            {m.common_save()}
          </SubmitButton>
        </>
      )}
    </>
  )

  // A built-in type with nothing to save has no footer: an empty bar says nothing.
  const hasFooter = changes > 0 || (manager && !builtIn)
  const body: ReactNode = (
    <div className="flex flex-col gap-6">
      {refusal && <Callout tone="danger" role="alert" title={refusal} />}
      <TemplateInfoFields
        formId={FORM_ID}
        formRef={ref}
        typeId={type.id}
        template={template}
        builtIn={builtIn}
        manager={manager}
        editable
        fetcher={infoFetcher}
        roles={type.roles}
        storedRole={type.storedRole}
        audience={type.audience}
        afterLength={
          !builtIn && <TypeRepetitions typeId={type.id} habit={habit} kind={template} seesThem={seesRepetitions} />
        }
      />
      {builtIn ? (
        <p className="text-muted-foreground text-sm">{m.settings_template_system_body_freeform()}</p>
      ) : (
        <>
          <KindFields typeId={type.id} fields={type.fields} />
          <TemplateSchedules
            typeId={type.id}
            rows={type.schedules}
            candidates={type.candidates}
            editable
            manager={manager}
          />
        </>
      )}
      <TypeDeleteDialog
        typeId={type.id}
        name={template.name}
        open={deleting}
        onOpenChange={setDeleting}
        trigger={deleteTrigger}
        onConfirm={() => menuFetcher.submit(intent('delete'), { method: 'post' })}
      />
    </div>
  )

  if (docked) {
    return (
      <SidePanel
        title={template.name}
        description={description}
        closeLabel={m.common_close()}
        onClose={onClose}
        actions={actions}
        footer={hasFooter ? footer : undefined}
        className="xl:w-[420px] xl:shrink-0"
      >
        {body}
      </SidePanel>
    )
  }
  return (
    <Sheet open onOpenChange={next => !next && onClose()}>
      <SheetContent data-type-sheet="" className="sm:max-w-md">
        <SheetHeader>
          <div className="flex items-center gap-2 pr-10">
            <SheetTitle className="flex-1">{template.name}</SheetTitle>
            {actions}
          </div>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="overflow-y-auto px-4 pb-4">{body}</div>
        {hasFooter && (
          <SheetFooter className="flex-row flex-wrap justify-end border-border border-t">{footer}</SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  )
}
