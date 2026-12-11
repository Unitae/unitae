import { SegmentedControl } from '@unitae/ui'
import { useState } from 'react'

import type { EnrolmentOptions } from '~/features/publishers/model/publisher-record.type'
import * as m from '~/i18n/paraglide/messages'

import { shortMonthLabel } from './enrolment-labels'
import { type MonthRef, MonthYearField } from './MonthYearField'

const OTHER = 'other'
const key = (ref: MonthRef) => `${ref.year}-${ref.month}`

interface MonthlyAuxiliaryChoiceProps {
  options: EnrolmentOptions
  start: MonthRef
  onStart: (month: MonthRef) => void
  goal: string
  goalChoices: number[]
  onGoal: (goal: string) => void
}

/**
 * A one-month auxiliary: this month, the next, or another month (a past one while catching up on past months), at the
 * congregation's rate for that month's service year or the reduced one.
 */
export function MonthlyAuxiliaryChoice({
  options,
  start,
  onStart,
  goal,
  goalChoices,
  onGoal,
}: MonthlyAuxiliaryChoiceProps) {
  const offered = (ref: MonthRef) => options.months.some(option => key(option) === key(ref))
  const [other, setOther] = useState(!offered(start))

  return (
    <div className="grid gap-3">
      <input type="hidden" name="monthlyGoal" value={goal} />
      <div className="flex flex-col gap-2">
        <span className="font-medium text-sm">{m.publishers_record_enrol_month()}</span>
        <SegmentedControl
          aria-label={m.publishers_record_enrol_month()}
          options={[
            ...options.months.map(option => ({
              value: key(option),
              label: shortMonthLabel(option.month, option.year),
            })),
            { value: OTHER, label: m.publishers_record_enrol_other_month() },
          ]}
          value={other ? OTHER : key(start)}
          onValueChange={value => {
            if (value === OTHER) return setOther(true)
            const option = options.months.find(candidate => key(candidate) === value)
            if (option == null) return
            setOther(false)
            onStart({ month: option.month, year: option.year })
          }}
        />
      </div>
      {other ? (
        <MonthYearField
          id="enrol-other-month"
          label={m.publishers_record_enrol_other_month()}
          names={{ month: 'startMonth', year: 'startYear' }}
          value={start}
          onChange={value => value && onStart(value)}
          years={options.years}
        />
      ) : (
        <>
          <input type="hidden" name="startMonth" value={start.month} />
          <input type="hidden" name="startYear" value={start.year} />
        </>
      )}
      <div className="flex flex-col gap-2">
        <span className="font-medium text-sm">{m.publishers_record_enrol_goal_short()}</span>
        <SegmentedControl
          aria-label={m.publishers_record_enrol_goal_short()}
          options={goalChoices.map(hours => ({
            value: String(hours),
            label: m.publishers_record_hours({ count: hours }),
          }))}
          value={goal}
          onValueChange={onGoal}
        />
      </div>
    </div>
  )
}
