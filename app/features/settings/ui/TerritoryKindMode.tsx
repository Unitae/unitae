import { SegmentedControl } from '@unitae/ui'
import { useState } from 'react'
import { KIND_MODE_FIELD_PREFIX } from '~/features/settings/schemas/territory-settings.schema'
import * as m from '~/i18n/paraglide/messages'

type Mode = 'Entrance' | 'Zone'

interface TerritoryKindModeProps {
  kindKey: string
  kindLabel: string
  /** How the kind is made now. */
  saved: Mode
  /** Its territories that have a zone, even one that isn't used now, and those that have none. */
  zones: { drawn: number; missing: number }
}

/** Whether a kind's territories are made by entrance or by zone, and what that means for those it already has. */
export function TerritoryKindMode({ kindKey, kindLabel, saved, zones }: TerritoryKindModeProps) {
  const [mode, setMode] = useState<Mode>(saved)
  const lines = kindModeLines(saved, mode, zones)

  return (
    <div className="flex flex-col items-start gap-2">
      <input type="hidden" name={`${KIND_MODE_FIELD_PREFIX}${kindKey}`} value={mode} />
      <SegmentedControl
        aria-label={m.settings_territories_kind_mode_label({ kind: kindLabel })}
        value={mode}
        onValueChange={setMode}
        options={[
          { value: 'Entrance', label: m.settings_territories_kind_mode_entrance() },
          { value: 'Zone', label: m.settings_territories_kind_mode_zone() },
        ]}
      />
      <div aria-live="polite" className="flex flex-col gap-1 text-muted-foreground text-sm empty:hidden">
        {lines.map(line => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </div>
  )
}

export function kindModeLines(saved: Mode, mode: Mode, { drawn, missing }: TerritoryKindModeProps['zones']): string[] {
  if (mode === 'Entrance') return saved === 'Zone' && drawn > 0 ? [m.settings_territories_kind_zones_off()] : []
  return [
    ...(saved === 'Entrance' && drawn > 0 ? [m.settings_territories_kind_zones_back({ count: drawn })] : []),
    ...(missing > 0 ? [m.settings_territories_kind_zones_missing({ count: missing })] : []),
  ]
}
