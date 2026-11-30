import { getFormProps, getInputProps, type SubmissionResult, useForm } from '@conform-to/react'
import { parseWithZod } from '@conform-to/zod/v4'
import { useEffect, useRef } from 'react'
import { useFetcher } from 'react-router'
import { dayLabel } from '~/features/events'
import { createTemplateSchema } from '~/features/settings/schemas/template.schema'
import * as m from '~/i18n/paraglide/messages'
import { Button } from '~/shared/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '~/shared/ui/dialog'
import { Input } from '~/shared/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/shared/ui/select'
import { SettingsField } from './SettingsField'

const WEEK = [1, 2, 3, 4, 5, 6, 0]

/** Creates a type from its name, day and times; its side panel opens to fill it in, and the dialog closes. */
export function NewTemplateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const fetcher = useFetcher<SubmissionResult<string[]>>()
  const [form, fields] = useForm({
    lastResult: fetcher.state === 'idle' ? fetcher.data : undefined,
    shouldValidate: 'onBlur',
    onValidate: ({ formData }) => parseWithZod(formData, { schema: createTemplateSchema }),
  })
  // Created: the action redirects to the type's panel on the same page, so the dialog closes itself, or it stays open
  // over the panel and a second click makes a second type. Refused: it stays open with its errors.
  const was = useRef(fetcher.state)
  useEffect(() => {
    const done = was.current !== 'idle' && fetcher.state === 'idle'
    was.current = fetcher.state
    if (done && fetcher.data?.status !== 'error') onOpenChange(false)
  }, [fetcher.state, fetcher.data, onOpenChange])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* No description: the title and the fields say it all (user, 2026-11-30). */}
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{m.settings_templates_new_button()}</DialogTitle>
        </DialogHeader>
        <fetcher.Form
          method="post"
          action="/settings/templates/new"
          {...getFormProps(form)}
          className="flex flex-col gap-4"
        >
          <SettingsField id={fields.name.id} label={m.common_name()} error={fields.name.errors?.[0]}>
            <Input
              {...getInputProps(fields.name, { type: 'text' })}
              placeholder={m.settings_template_new_name_placeholder()}
              autoComplete="off"
            />
          </SettingsField>
          <SettingsField id={fields.weekDay.id} label={m.settings_template_edit_weekday_label()}>
            <Select name={fields.weekDay.name} defaultValue="none">
              <SelectTrigger id={fields.weekDay.id} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{m.settings_templates_one_time()}</SelectItem>
                {WEEK.map(day => (
                  <SelectItem key={day} value={String(day)}>
                    {dayLabel(day)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsField>
          <div className="grid grid-cols-2 gap-3">
            <SettingsField
              id={fields.startTime.id}
              label={m.settings_template_edit_start_time_label()}
              error={fields.startTime.errors?.[0]}
            >
              <Input {...getInputProps(fields.startTime, { type: 'time' })} defaultValue="19:00" />
            </SettingsField>
            <SettingsField
              id={fields.endTime.id}
              label={m.settings_template_edit_end_time_label()}
              error={fields.endTime.errors?.[0]}
            >
              <Input {...getInputProps(fields.endTime, { type: 'time' })} defaultValue="21:00" />
            </SettingsField>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {m.common_cancel()}
            </Button>
            <Button type="submit" disabled={fetcher.state !== 'idle'}>
              {m.settings_templates_new_submit()}
            </Button>
          </DialogFooter>
        </fetcher.Form>
      </DialogContent>
    </Dialog>
  )
}
