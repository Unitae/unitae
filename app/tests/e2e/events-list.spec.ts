import { expect, test } from '@playwright/test'
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, login } from './helpers/auth'

// The events list (spec D64, D66; plan 8a): « À venir », « À préparer » and « Passés », eight more weeks at a time, and
// a « Types » filter each person finds again on coming back. Nothing is saved.

const PREPARE_URL_RE = /[?&]view=prepare/
const PAST_URL_RE = /[?&]view=past/
const WEEKS_URL_RE = /[?&]weeks=16/
const TYPE_URL_RE = /[?&]type=\d+/
const FILTERS_RE = /^Filtres/
const MORE_WEEKS_RE = /^Afficher 8 semaines de plus$/
const UNTIL_RE = /^Jusqu’au /
const SINCE_RE = /^Depuis le /

test.describe('Events list', () => {
  test.beforeEach(async ({ page }) => {
    const loggedIn = await login(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD)
    if (!loggedIn) test.skip()
    await page.setViewportSize({ width: 1440, height: 1000 })
    // A congregation with no event yet shows the empty page, with no views nor filters.
    await page.goto('/programs')
    await page.waitForLoadState('networkidle')
    if ((await page.getByRole('searchbox').count()) === 0) test.skip(true, 'No event in this congregation yet')
  })

  test('reads the weeks ahead, what to prepare, and the weeks past', async ({ page }) => {
    await page.goto('/programs')
    await expect(page.getByText(UNTIL_RE)).toBeVisible()

    await page.getByRole('button', { name: 'À préparer' }).click()
    await expect(page).toHaveURL(PREPARE_URL_RE)
    await expect(page.getByText(UNTIL_RE)).toBeVisible()

    await page.getByRole('button', { name: 'Passés' }).click()
    await expect(page).toHaveURL(PAST_URL_RE)
    await expect(page.getByText(SINCE_RE)).toBeVisible()
  })

  test('shows eight more weeks', async ({ page }) => {
    await page.goto('/programs')
    const before = await page.getByText(UNTIL_RE).innerText()

    await page.getByRole('button', { name: MORE_WEEKS_RE }).click()
    await expect(page).toHaveURL(WEEKS_URL_RE)
    await expect(page.getByText(UNTIL_RE)).not.toHaveText(before)
  })

  test('remembers the types chosen, until they are cleared', async ({ page }) => {
    await page.goto('/programs')
    await page.getByRole('button', { name: FILTERS_RE }).click()
    const types = page.locator('[id^="filter-type-"]')
    // A congregation with a single type has nothing to narrow.
    if ((await types.count()) < 2) test.skip()

    await types.first().click()
    await expect(page).toHaveURL(TYPE_URL_RE)
    await page.keyboard.press('Escape')

    await page.goto('/')
    await page.goto('/programs')
    await expect(page).toHaveURL(TYPE_URL_RE)
    const remembered = page.url()

    // The sidebar's link reaches the bare address from the page itself: the filter stays remembered.
    await page.getByRole('navigation').getByRole('link', { name: 'Évènements', exact: true }).first().click()
    await page.waitForLoadState('networkidle')
    await page.goto('/')
    await page.goto('/programs')
    await expect(page).toHaveURL(remembered)

    await page.getByRole('link', { name: 'Tout effacer' }).click()
    await expect(page).not.toHaveURL(TYPE_URL_RE)
    await page.goto('/programs')
    await expect(page.getByText(UNTIL_RE)).toBeVisible()
    await expect(page).not.toHaveURL(TYPE_URL_RE)
  })
})
