import { TimeField, type TimeFieldProps } from '@unitae/ui'

import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'

/**
 * The app's time field: a time of day written the reader's way (« 09:30 » in French, « 9:30 AM » in US English), typed
 * with or without a separator or picked from a list of times at a quarter hour. Posts `HH:MM` under `name`.
 */
export function TimeInput(props: Omit<TimeFieldProps, 'locale' | 'labels'>) {
  return <TimeField locale={getLocale()} labels={{ openList: m.time_field_open_list() }} {...props} />
}
