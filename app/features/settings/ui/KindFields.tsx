import { Callout } from '@unitae/ui'
import { ChevronDown, ChevronUp, Eye, Pencil, Plus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useFetcher } from 'react-router'
import { FIELD_NAME_MAX, KIND_FIELD_TYPES, type KindField, type KindFieldType } from '~/features/events'
import { ConfirmDialog } from '~/features/settings/ui/ConfirmDialog'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Checkbox } from '~/shared/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/shared/ui/dialog'
import { Input } from '~/shared/ui/input'
import { Label } from '~/shared/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { Textarea } from '~/shared/ui/textarea'

/** A question's kind, in words. */
export const fieldTypeLabel: Record<KindFieldType, () => string> = {
  text: () => m.event_field_type_text(),
  longText: () => m.event_field_type_long_text(),
  choice: () => m.event_field_type_choice(),
  link: () => m.event_field_type_link(),
  date: () => m.event_field_type_date(),
  person: () => m.event_field_type_person(),
}

type Reply = { status?: string; error?: Record<string, string[]> }

/** The refusal the list shows: a move's or a removal's, never the question dialog's, even once it is cancelled. */
export function listRefusalOf(refusal: string | undefined, from: 'list' | 'dialog' | null, dialogOpen: boolean) {
  return from === 'list' && !dialogOpen ? refusal : undefined
}

/**
 * A type's questions in its side panel (« TourB-Type », « Informations »; spec D15, D59, D60): each with its kind and
 * whether board documents show it, in their order. Whoever edits the type (a templates' manager, or its own responsible,
 * D70) adds, changes, moves and removes them; an event of the type answers them on its form.
 */
export function KindFields({ typeId, fields }: { typeId: number; fields: KindField[] }) {
  const fetcher = useFetcher<Reply>()
  const [editing, setEditing] = useState<KindField | 'new' | null>(null)
  const [removing, setRemoving] = useState<KindField | null>(null)
  // The dialog waits for the server: it closes once saved, and keeps what was typed beside a refusal.
  const [awaiting, setAwaiting] = useState<'sent' | 'answering' | null>(null)
  const [dialogRefusal, setDialogRefusal] = useState<string>()
  // Where the last request came from: its refusal shows there.
  const [from, setFrom] = useState<'list' | 'dialog' | null>(null)
  const busy = fetcher.state !== 'idle'
  const refusal = fetcher.state === 'idle' ? fetcher.data?.error?.['']?.join(' ') : undefined
  const listRefusal = listRefusalOf(refusal, from, editing != null)
  useEffect(() => {
    if (awaiting == null) return
    if (busy) {
      if (awaiting === 'sent') setAwaiting('answering')
      return
    }
    // Idle again after the dialog's own request: its answer.
    if (awaiting !== 'answering') return
    setAwaiting(null)
    setDialogRefusal(refusal)
    if (refusal == null) setEditing(null)
  }, [awaiting, busy, refusal])
  const open = (field: KindField | 'new') => {
    setDialogRefusal(undefined)
    setEditing(field)
  }
  const submit = (fields: Record<string, string | string[]>, origin: 'list' | 'dialog' = 'list') => {
    setFrom(origin)
    const form = new FormData()
    form.set('typeId', String(typeId))
    for (const [name, value] of Object.entries(fields)) {
      for (const each of Array.isArray(value) ? value : [value]) form.append(name, each)
    }
    fetcher.submit(form, { method: 'post' })
  }
  const move = (from: number, to: number) => {
    const ids = fields.map(field => String(field.id))
    const [moved] = ids.splice(from, 1)
    ids.splice(to, 0, moved)
    submit({ intent: 'order-fields', fieldId: ids })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-medium text-sm">{m.settings_template_fields_title()}</h3>
        <p className="text-faint text-xs">{m.settings_template_fields_hint()}</p>
      </div>
      {listRefusal && <Callout tone="danger" role="alert" title={listRefusal} />}
      {fields.length === 0 ? (
        <p className="text-muted-foreground text-sm">{m.settings_template_fields_empty()}</p>
      ) : (
        <ul aria-label={m.settings_template_fields_title()} className="flex flex-col rounded-md border border-border">
          {fields.map((field, index) => (
            <li key={field.id} className="flex items-center gap-1 border-border border-b pr-1.5 last:border-b-0">
              <div className="flex min-h-11 min-w-0 flex-1 flex-col justify-center px-2.5 py-1.5 text-sm">
                <span className="truncate">{field.name}</span>
                <span className="text-faint text-xs">{fieldTypeLabel[field.type]()}</span>
              </div>
              <span className="flex items-center gap-1 text-faint text-xs">
                <Eye aria-hidden="true" className={field.showOnDocuments ? 'size-3.5' : 'size-3.5 opacity-40'} />
                {field.showOnDocuments ? m.settings_template_fields_shown() : m.settings_template_fields_hidden()}
              </span>
              {fields.length > 1 && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy || index === 0}
                    aria-label={m.settings_template_fields_up({ name: field.name })}
                    onClick={() => move(index, index - 1)}
                  >
                    <ChevronUp />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy || index === fields.length - 1}
                    aria-label={m.settings_template_fields_down({ name: field.name })}
                    onClick={() => move(index, index + 1)}
                  >
                    <ChevronDown />
                  </Button>
                </>
              )}
              <Button
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={m.settings_template_fields_edit({ name: field.name })}
                onClick={() => open(field)}
              >
                <Pencil />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={m.settings_template_fields_remove({ name: field.name })}
                onClick={() => setRemoving(field)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button variant="outline" size="sm" className="self-start" disabled={busy} onClick={() => open('new')}>
        <Plus aria-hidden="true" />
        {m.settings_template_fields_add()}
      </Button>
      {editing != null && (
        <KindFieldDialog
          field={editing === 'new' ? null : editing}
          busy={busy}
          refusal={dialogRefusal}
          onClose={() => setEditing(null)}
          onSubmit={values => {
            submit(values, 'dialog')
            setAwaiting('sent')
          }}
        />
      )}
      <ConfirmDialog
        open={removing != null}
        onOpenChange={open => !open && setRemoving(null)}
        title={m.settings_template_fields_remove_title({ name: removing?.name ?? '' })}
        description={m.settings_template_fields_remove_description()}
        confirmLabel={m.settings_template_fields_remove({ name: removing?.name ?? '' })}
        destructive
        onConfirm={() => {
          if (removing != null) submit({ intent: 'delete-field', fieldId: String(removing.id) })
          setRemoving(null)
        }}
      />
    </div>
  )
}

/** Adds a question, or changes one: its name, a choice's options and whether documents show it; its kind stays. */
function KindFieldDialog({
  field,
  busy,
  refusal,
  onClose,
  onSubmit,
}: {
  field: KindField | null
  busy: boolean
  refusal: string | undefined
  onClose: () => void
  onSubmit: (values: Record<string, string>) => void
}) {
  const [type, setType] = useState<KindFieldType>(field?.type ?? 'text')
  const [name, setName] = useState(field?.name ?? '')
  const [options, setOptions] = useState((field?.options ?? []).join('\n'))
  const [shown, setShown] = useState(field?.showOnDocuments ?? true)
  const title = field == null ? m.settings_template_fields_add() : m.settings_template_fields_edit({ name: field.name })
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={event => {
            event.preventDefault()
            onSubmit({
              intent: field == null ? 'add-field' : 'update-field',
              ...(field == null ? { type } : { fieldId: String(field.id) }),
              name,
              ...(type === 'choice' ? { options } : {}),
              ...(shown ? { showOnDocuments: 'on' } : {}),
            })
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kind-field-name">{m.settings_template_fields_name()}</Label>
            <Input
              id="kind-field-name"
              value={name}
              onChange={event => setName(event.target.value)}
              maxLength={FIELD_NAME_MAX}
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="kind-field-type">{m.settings_template_fields_type()}</Label>
            <Select value={type} onValueChange={value => setType(value as KindFieldType)} disabled={field != null}>
              <SelectTrigger id="kind-field-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KIND_FIELD_TYPES.map(each => (
                  <SelectItem key={each} value={each}>
                    {fieldTypeLabel[each]()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {field != null && <p className="text-faint text-xs">{m.settings_template_fields_type_hint()}</p>}
          </div>
          {type === 'choice' && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="kind-field-options">{m.settings_template_fields_options()}</Label>
              <Textarea
                id="kind-field-options"
                rows={4}
                value={options}
                onChange={event => setOptions(event.target.value)}
              />
              <p className="text-faint text-xs">{m.settings_template_fields_options_hint()}</p>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Checkbox id="kind-field-shown" checked={shown} onCheckedChange={checked => setShown(checked === true)} />
            <Label htmlFor="kind-field-shown">{m.settings_template_fields_show()}</Label>
          </div>
          {refusal && <Callout tone="danger" role="alert" title={refusal} />}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {m.common_cancel()}
            </Button>
            <Button type="submit" disabled={busy}>
              {m.common_save()}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
