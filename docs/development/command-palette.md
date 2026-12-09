# Command palette

The command palette opens with ⌘K (Ctrl+K on other platforms) or from the search button in the sidebar, the page
top bar and the mobile header. It lists the pages the current reader may open, and filters them as they type. It
does not search data: there is no search endpoint, no quick actions and no recent items.

## Where the code lives

| Piece | File |
| --- | --- |
| Palette component (list, filter, keyboard handling) | `app/shared/ui/CommandPalette.tsx` |
| Lazy loading and the ⌘K / Ctrl+K shortcut | `app/shared/ui/AppLayout.tsx` |
| Search button that opens it (sidebar, page top bar, mobile header) | `app/shared/ui/AppLayout.tsx`, `app/shared/ui/PageTopbar.tsx` |
| Navigation catalogue the palette reads | `app/shared/ui/navigation-config.ts` |
| Settings parts (labels and icons) | `app/shared/ui/settings-entries.ts`, `app/features/settings/settings-sections.ts` |
| Permissions passed to the palette | `app/shell/_authenticated-layout.tsx` (loader) |

## How it is loaded

`AppLayout.tsx` imports the palette with `lazy()`, so its code is fetched on the first opening. Once opened, it
stays mounted so its closing animation runs. The shortcut toggles the palette from a document-level `keydown`
listener. The sidebar, the page top bar and the mobile header call the same `openSearch` function from the shell
context.

## How entries are built

`getNavigationItems(permissions)`, a private function in `CommandPalette.tsx`, builds the list on every change of
the `permissions` prop. It does not own any gating rule. It reuses the sidebar's catalogue:

1. `buildTabBar(permissions)` gives the home entry and the tabs. Only the Board tab is kept.
2. `buildPersonalItems()` gives the personal entries, without the profile entry, which is added at the end.
3. `buildManagementSections(permissions)` gives the sections' items. The Settings item is skipped, and an extra
   entry for the Pioneers page follows the Activity item.
4. `permissions.settingsLinks` gives one entry per part of Settings. The `subscription` link is skipped.
5. The profile and notifications entries are appended. Duplicates are removed by `id`, keeping the first.

Because every entry comes from a builder the sidebar also uses, a page hidden in the sidebar is hidden in the
palette. To add a page, add it to `navigation-config.ts` (or to `settingsLinksFor` for a Settings part) and the
palette follows. Do not add a separate list to the palette.

The `permissions` object is built in the loader of `app/shell/_authenticated-layout.tsx`, which passes the
sidebar's `NavigationPermissions` (`navigation-config.ts`) and the `settingsLinks` computed by `settingsLinksFor`.

## Filtering and keyboard

- The filter is a case-insensitive `includes()` on the entry label. Diacritics are not folded, so a label is
  matched only with its own accents.
- The selected row is a position (`selectedIndex`). It resets to the first row when the number of matches
  changes. Hovering a row selects it.
- ↑ and ↓ move the selection, Enter opens the selected entry, and Escape closes the dialog (provided by the
  dialog primitive).
- Entries are `<button>` elements. There are no ARIA combobox or listbox roles.

## Strings

The palette uses these message keys from `app/i18n/messages/en.json`: `command_palette_placeholder`,
`command_palette_navigation`, `command_palette_no_results`, and `command_palette_hint_navigate`, `_hint_open`,
`_hint_close`. Entry labels use the keys of the pages they point to. A new key must exist in every language, as
described in [internationalization.md](internationalization.md).

## Not built

These items were proposed and did not ship. Do not assume they exist:

- A search endpoint over territories, buildings, publishers, events or documents.
- Quick-create entries, theme entries, and log out or other session actions.
- Recent items, and in-row contextual actions.
- Accessibility roles (combobox, listbox, option) and a live region for result counts.
- Diacritic-insensitive matching, and a "no results" state that distinguishes errors from empty results.
- A help article about the palette, and a link to help from the palette.

## Permissions

The palette adds no permission check of its own. Access to each entry is whatever the sidebar and the Settings
catalogue already grant. A page the reader may not open is not in the list.
