import { expect, test } from '@playwright/test'
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, login } from './helpers/auth'

// The calendar (spec §6.1, plan 8b): « Liste / Calendrier » on the title's row, one week at a time with « Aujourd’hui »
// and its arrows, the list's own remembered « Types », and each block opening its event. Nothing is saved.

const CALENDAR_URL_RE = /\/programs\/calendar(?:\?|$)/
const WEEK_URL_RE = /[?&]week=\d{4}-\d{2}-\d{2}/
const TYPE_URL_RE = /[?&]type=\d+/
const EVENT_URL_RE = /\/programs\/events\/\d+/
const FILTERS_RE = /^Filtres/
const GROUPS_RE = /\d+ groupes : /

test.describe('Events calendar', () => {
  test.beforeEach(async ({ page }) => {
    const loggedIn = await login(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD)
    if (!loggedIn) test.skip()
    await page.setViewportSize({ width: 1440, height: 1000 })
  })

  test('opens from the list, steps from week to week, and goes back to the list', async ({ page }) => {
    await page.goto('/programs')
    await page.getByRole('group', { name: 'Affichage' }).getByRole('button', { name: 'Calendrier' }).click()
    await expect(page).toHaveURL(CALENDAR_URL_RE)
    await expect(page.getByRole('link', { name: 'Semaine suivante' })).toBeVisible()
    const label = page.locator('[aria-live="polite"]').first()
    const thisWeek = (await label.textContent()) ?? ''

    await page.getByRole('link', { name: 'Semaine suivante' }).click()
    await expect(page).toHaveURL(WEEK_URL_RE)
    await expect(label).not.toHaveText(thisWeek)

    await page.getByRole('link', { name: 'Aujourd’hui' }).click()
    await expect(page).not.toHaveURL(WEEK_URL_RE)
    await expect(label).toHaveText(thisWeek)

    await page.getByRole('group', { name: 'Affichage' }).getByRole('button', { name: 'Liste' }).click()
    await expect(page).toHaveURL(url => url.pathname === '/programs')
  })

  test('filters by the types only, and keeps them for the list', async ({ page }) => {
    await page.goto('/programs/calendar')
    await page.getByRole('button', { name: FILTERS_RE }).click()
    // The arrows take the place of the list's dates.
    await expect(page.locator('#events-dates-from')).toHaveCount(0)
    const types = page.locator('[id^="filter-type-"]')
    if ((await types.count()) < 2) test.skip()

    await types.first().click()
    await expect(page).toHaveURL(TYPE_URL_RE)
    await page.keyboard.press('Escape')
    await page.getByRole('link', { name: 'Semaine suivante' }).click()
    await expect(page).toHaveURL(TYPE_URL_RE)

    // The list finds the same types, remembered for this person (D66), even showing no event.
    await page.getByRole('group', { name: 'Affichage' }).getByRole('button', { name: 'Liste' }).click()
    await expect(page).toHaveURL(url => url.pathname === '/programs' && TYPE_URL_RE.test(url.search))
    // Back on the calendar, whose chips always show, clearing them clears them for both.
    await page.getByRole('group', { name: 'Affichage' }).getByRole('button', { name: 'Calendrier' }).click()
    await expect(page).toHaveURL(url => url.pathname === '/programs/calendar' && TYPE_URL_RE.test(url.search))
    await page.getByRole('link', { name: 'Tout effacer' }).click()
    await expect(page).not.toHaveURL(TYPE_URL_RE)
    await page.getByRole('group', { name: 'Affichage' }).getByRole('button', { name: 'Liste' }).click()
    await expect(page).toHaveURL(url => url.pathname === '/programs')
    await expect(page).not.toHaveURL(TYPE_URL_RE)
  })

  test('opens an event from its block', async ({ page }) => {
    await page.goto('/programs/calendar')
    // The first week of the next eight holding an event of hours.
    let block = page.locator('ul[aria-label] a[href^="/programs/events/"]').first()
    for (let step = 0; step < 8 && (await block.count()) === 0; step++) {
      await page.getByRole('link', { name: 'Semaine suivante' }).click()
      await page.waitForLoadState('networkidle')
      block = page.locator('ul[aria-label] a[href^="/programs/events/"]').first()
    }
    if ((await block.count()) === 0) test.skip(true, 'No event of hours in the next eight weeks')

    await block.click()
    await expect(page).toHaveURL(EVENT_URL_RE)
  })

  test('opens the events merged in one block from its menu of groups', async ({ page }) => {
    await page.goto('/programs/calendar')
    // Events for groups at the same hours (field service by group, for instance), in the next eight weeks.
    let merged = page.locator('ul[aria-label] button').first()
    for (let step = 0; step < 8 && (await merged.count()) === 0; step++) {
      await page.getByRole('link', { name: 'Semaine suivante' }).click()
      await page.waitForLoadState('networkidle')
      merged = page.locator('ul[aria-label] button').first()
    }
    if ((await merged.count()) === 0) test.skip(true, 'No events for groups at the same hours in the next eight weeks')

    await expect(merged).toHaveAccessibleName(GROUPS_RE)
    await merged.click()
    const lines = page.getByRole('menuitem')
    expect(await lines.count()).toBeGreaterThan(1)
    await lines.first().click()
    await expect(page).toHaveURL(EVENT_URL_RE)
  })

  test('lists the week’s days one under the other on a phone, each event opening its page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/programs/calendar')
    // The grid is for wider screens: its day columns are not shown.
    await expect(page.locator('ul[aria-label]').first()).toBeHidden()
    let row = page.locator('section[aria-labelledby] li > a').first()
    for (let step = 0; step < 8 && (await row.count()) === 0; step++) {
      await page.getByRole('link', { name: 'Semaine suivante' }).click()
      await page.waitForLoadState('networkidle')
      row = page.locator('section[aria-labelledby] li > a').first()
    }
    if ((await row.count()) === 0) test.skip(true, 'No event in the next eight weeks')

    await expect(page.locator('section[aria-labelledby] h2').first()).toBeVisible()
    expect((await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await row.click()
    await expect(page).toHaveURL(EVENT_URL_RE)
  })

  test('opens a merged block’s menu on a tap, never when a finger only lands on it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/programs/calendar')
    let merged = page.locator('section[aria-labelledby] li > button').first()
    for (let step = 0; step < 8 && (await merged.count()) === 0; step++) {
      await page.getByRole('link', { name: 'Semaine suivante' }).click()
      await page.waitForLoadState('networkidle')
      merged = page.locator('section[aria-labelledby] li > button').first()
    }
    if ((await merged.count()) === 0) test.skip(true, 'No events for groups at the same hours in the next eight weeks')

    // A finger landing may start a scroll: nothing opens until it lifts as a tap.
    const touch = { pointerType: 'touch', button: 0, isPrimary: true, bubbles: true }
    await merged.dispatchEvent('pointerdown', touch)
    await expect(page.getByRole('menu')).toHaveCount(0)
    await merged.dispatchEvent('pointerup', touch)
    await merged.dispatchEvent('click')
    await expect(page.getByRole('menu')).toBeVisible()
    expect(await page.getByRole('menuitem').count()).toBeGreaterThan(1)
  })
})
