import * as m from '~/i18n/paraglide/messages'
import { getRoleDisplayName, type RoleOption } from '~/shared/types/role'
import { ChoiceChips } from '~/shared/ui/ChoiceChips'

interface RoleChipsProps {
  roles: RoleOption[]
  selectedIds: number[]
  /** The form field: one hidden input per chosen role, under this name. */
  name: string
  /** What applies while no role is chosen, e.g. « Proclamateur (par défaut) ». */
  defaultLabel: string
  /** When provided, the field is controlled: the chosen roles live in the parent. */
  onChange?: (next: number[]) => void
  /** Element id whose text labels the field, for screen readers. */
  labelledBy?: string
}

/**
 * The roles allowed for something: the chosen ones as chips, the others behind « Ajouter un rôle » with a search.
 * While none is chosen the default shows as a faint chip without a remove button: removing it would change nothing.
 */
export function RoleChips({ roles, ...props }: RoleChipsProps) {
  return (
    <ChoiceChips
      {...props}
      options={roles.map(role => ({ id: role.id, label: getRoleDisplayName(role), builtIn: role.isBuiltIn }))}
      labels={{
        add: m.role_chips_add(),
        remove: role => m.role_chips_remove({ role }),
        search: m.role_chips_search(),
        noMatch: m.role_chips_no_match(),
      }}
    />
  )
}
