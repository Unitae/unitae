import { expect, test } from '@playwright/test'
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, login } from './helpers/auth'

// Nothing here is saved: the page is checked up to what it would create, so the suite leaves no programme behind.

const OTHER_EVENT_RE = /^Autre évènement/
const SUBMIT_SINGLE_RE = /^Créer l’évènement$/
const END_ERROR_RE = /Après le début/
const NEW_URL_RE = /\/programs\/new/
const PAST_ERROR = 'Pas avant aujourd’hui.'
const TIME_ERROR_RE = /Une heure, comme/

test.describe('Programme creation', () => {
  test.beforeEach(async ({ page }) => {
    const loggedIn = await login(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD)
    if (!loggedIn) test.skip()
  })

  test('opens on the day asked for from the programmes list', async ({ page }) => {
    await page.goto('/programs/new?day=2030-01-07')

    // The date field posts its day as YYYY-MM-DD through a hidden input; the visible one writes it out.
    await expect(page.locator('input[type="hidden"][name="day"]')).toHaveValue('2030-01-07')
  })

  // « Créer » on an empty week gone by: the page opens on that week's day, and says why once saved.
  test('opens on a day gone by, and refuses it on save under its field', async ({ page }) => {
    await page.goto('/programs/new?day=2020-01-06')
    await expect(page.locator('input[type="hidden"][name="day"]')).toHaveValue('2020-01-06')
    await page.getByRole('radio').first().click()
    await page.getByRole('button', { name: SUBMIT_SINGLE_RE }).click()

    await expect(page.getByText(PAST_ERROR)).toBeVisible()
    await expect(page).toHaveURL(NEW_URL_RE)
  })

  test('refuses another event that ends before it starts, keeping what was typed', async ({ page }) => {
    await page.goto('/programs/new')
    await page.getByText(OTHER_EVENT_RE).click()
    await page.locator('#creation-name').fill('Nettoyage de la salle')
    // Typed in the reader's order (day, month, year), committed when the field is left.
    await page.locator('#creation-day').fill('12/01/2030')
    await page.locator('#creation-day').press('Tab')
    await page.locator('#creation-start').fill('09:00')
    await page.locator('#creation-end').fill('08:30')
    await page.getByRole('button', { name: SUBMIT_SINGLE_RE }).click()

    await expect(page.getByText(END_ERROR_RE)).toBeVisible()
    await expect(page).toHaveURL(NEW_URL_RE)
    await expect(page.locator('#creation-name')).toHaveValue('Nettoyage de la salle')
  })

  // Emptied, the hours are never taken from the kind behind the person's back; picking another kind drops the refusal.
  test('refuses a cleared time of a kind, until another kind is picked', async ({ page }) => {
    await page.goto('/programs/new?day=2030-01-07')
    // « Autre évènement » shows its name once the page is interactive: a field emptied before that is filled back.
    await page.getByText(OTHER_EVENT_RE).click()
    await expect(page.locator('#creation-name')).toBeVisible()
    await page.getByRole('radio').first().click()
    const end = page.locator('#creation-end')
    await expect(end).not.toHaveValue('')
    await end.fill('')
    await page.getByRole('button', { name: SUBMIT_SINGLE_RE }).click()

    await expect(page.getByText(TIME_ERROR_RE)).toBeVisible()
    await expect(page).toHaveURL(NEW_URL_RE)
    await expect(end).toHaveValue('')

    await page.getByText(OTHER_EVENT_RE).click()
    await expect(page.getByText(TIME_ERROR_RE)).toBeHidden()
  })
})
