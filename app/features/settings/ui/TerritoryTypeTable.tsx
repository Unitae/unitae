import { Tag } from '@unitae/ui'
import * as m from '~/i18n/paraglide/messages'
import { openRowOnClick } from '~/shared/ui/row-click'
import { cn } from '~/shared/utils/utils'

export interface TerritoryTypeRow {
  id: number
  name: string
  letter: string
  mode: 'Entrance' | 'Zone'
  days: number
  /** Who may receive its territories, in words. */
  roles: string
  /** The Phone type while it is turned off. */
  off: boolean
}

const headClass = 'h-10 whitespace-nowrap border-border border-b px-3.5 text-left font-medium text-faint text-sm'
const cellClass = 'h-10 border-border border-b px-3.5 group-last:border-b-0'
const wideOnly = 'max-md:hidden'

interface TerritoryTypeTableProps {
  /** Names the table: its group's title. */
  label: string
  rows: TerritoryTypeRow[]
  selectedId: number | null
  onSelect: (row: TerritoryTypeRow, trigger: HTMLElement) => void
}

/** One group of territory types, a row each. A row opens its type; on a phone everything but the name goes under it. */
export function TerritoryTypeTable({ label, rows, selectedId, onSelect }: TerritoryTypeTableProps) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table aria-label={label} className="w-full table-fixed border-collapse text-sm">
        <thead className={wideOnly}>
          <tr>
            <th className={headClass}>{m.settings_territory_types_col_type()}</th>
            <th className={cn(headClass, 'w-20')}>{m.settings_territory_types_col_letter()}</th>
            <th className={cn(headClass, 'w-32')}>{m.settings_territory_types_col_mode()}</th>
            <th className={cn(headClass, 'w-28 docked:hidden')}>{m.settings_territory_types_col_duration()}</th>
            <th className={cn(headClass, 'w-64 docked:hidden')}>{m.settings_territory_types_col_roles()}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const mode = modeLabel(row.mode)
            const days = m.settings_territory_types_days({ count: row.days })
            return (
              <tr
                key={row.id}
                onClick={openRowOnClick}
                className={cn(
                  'group relative cursor-pointer transition-colors duration-(--u-duration-fast)',
                  row.id === selectedId ? 'bg-selected' : 'hover:bg-hover',
                )}
              >
                <td className={cn(cellClass, 'max-md:py-2.5')}>
                  <button
                    type="button"
                    aria-pressed={row.id === selectedId}
                    onClick={event => onSelect(row, event.currentTarget)}
                    data-row-primary
                    className="flex max-w-full items-center gap-2 rounded-sm text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="truncate">{row.name}</span>
                    {row.off && <Tag>{m.settings_territory_types_off()}</Tag>}
                  </button>
                  <span className="block text-faint text-sm tabular-nums md:hidden">
                    {row.letter} · {mode} · {days}
                  </span>
                </td>
                <td className={cn(cellClass, wideOnly, 'text-muted-foreground')}>{row.letter}</td>
                <td className={cn(cellClass, wideOnly, 'text-muted-foreground')}>{mode}</td>
                <td className={cn(cellClass, wideOnly, 'text-muted-foreground tabular-nums docked:hidden')}>{days}</td>
                <td
                  className={cn(cellClass, wideOnly, 'truncate text-muted-foreground docked:hidden')}
                  title={row.roles}
                >
                  {row.roles}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function modeLabel(mode: 'Entrance' | 'Zone'): string {
  return mode === 'Zone' ? m.settings_territories_kind_mode_zone() : m.settings_territories_kind_mode_entrance()
}
