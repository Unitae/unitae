import { expect, test } from '@playwright/test'
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, login } from './helpers/auth'

// « Évènements récurrents » under Réunions (spec D56, plan 7d-2c): reached from the sidebar, a row opens its repetition
// beside the list, and ended ones show on request. Nothing is saved.

const REPETITIONS_URL_RE = /\/programs\/repetitions/
const OPEN_URL_RE = /[?&]repetition=\d+/
const ENDED_URL_RE = /[?&]ended=1/
const PANEL_TITLE_RE = /^Chaque /
const NO_MATCH = 'Aucune récurrence ne correspond.'
const NEW_URL_RE = /\/programs\/repetitions\/new/
const KIND_URL_RE = /[?&]kind=\d+/
const END_BUTTON_RE = /^(Arrêter|Changer la fin)…$/
const TYPE_HOURS_RE = /· \d{2}:\d{2} – \d{2}:\d{2}/

test.describe('Repetitions page', () => {
  test.beforeEach(async ({ page }) => {
    const loggedIn = await login(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD)
    if (!loggedIn) test.skip()
  })

  test('opens from the sidebar, under Réunions', async ({ page }) => {
    await page.goto('/programs')
    await page.getByRole('navigation').getByRole('link', { name: 'Évènements récurrents' }).first().click()

    await expect(page).toHaveURL(REPETITIONS_URL_RE)
    await expect(page.getByRole('heading', { level: 1, name: 'Évènements récurrents' })).toBeVisible()
  })

  test('opens a repetition beside the list, and closes it', async ({ page }) => {
    await page.goto('/programs/repetitions')
    const rows = page.locator('[data-row-primary]')
    // A congregation with no recurring kind has nothing to open.
    if ((await rows.count()) === 0) test.skip()

    await rows.first().click()
    await expect(page).toHaveURL(OPEN_URL_RE)
    await expect(page.getByRole('heading', { name: PANEL_TITLE_RE })).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page).not.toHaveURL(OPEN_URL_RE)
  })

  test('narrows the list by name, and lists the ended repetitions on request', async ({ page }) => {
    await page.goto('/programs/repetitions')
    if ((await page.locator('[data-row-primary]').count()) === 0) test.skip()

    await page.getByRole('searchbox', { name: 'Rechercher une récurrence' }).fill('zzz-aucune-récurrence')
    await expect(page.getByText(NO_MATCH)).toBeVisible()

    await page.getByLabel('Afficher les récurrences terminées').click()
    await expect(page).toHaveURL(ENDED_URL_RE)
  })

  // Nothing is saved: the form is checked up to what it would create.
  test('opens « Nouvelle règle de récurrence », a kind’s form with its rhythm prefilled', async ({ page }) => {
    await page.goto('/programs/repetitions')
    await page.getByRole('link', { name: 'Nouvelle règle de récurrence' }).first().click()
    await expect(page).toHaveURL(NEW_URL_RE)
    const kinds = page.getByRole('region', { name: 'Type' }).getByRole('link')
    if ((await kinds.count()) === 0) test.skip()

    await kinds.first().click()
    await expect(page).toHaveURL(KIND_URL_RE)
    await expect(page.getByLabel('Chaque semaine, le')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Créer la règle de récurrence' })).toBeVisible()
  })

  // Nothing is saved: the dialog is checked up to what it says stopping would do.
  test('says what stopping a repetition takes away, and cancels', async ({ page }) => {
    await page.goto('/programs/repetitions')
    const rows = page.locator('[data-row-primary]')
    if ((await rows.count()) === 0) test.skip()
    await rows.first().click()
    const stop = page.getByRole('button', { name: END_BUTTON_RE })
    await expect(stop).toBeVisible()
    await stop.click()

    const dialog = page.getByRole('dialog').filter({ has: page.getByLabel('Dernier jour') })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Annuler' }).click()
    await expect(dialog).toBeHidden()
    await expect(stop).toBeFocused()
  })

  // Nothing is saved: the form is checked up to what it says the change would do.
  test('says what a change from a date would do, once something changes', async ({ page }) => {
    await page.goto('/programs/repetitions')
    const rows = page.locator('[data-row-primary]')
    if ((await rows.count()) === 0) test.skip()
    await rows.first().click()
    await page.getByRole('link', { name: 'Modifier', exact: true }).click()

    const save = page.getByRole('button', { name: 'Enregistrer' })
    await expect(page.getByRole('heading', { name: 'Prochains évènements' })).toBeVisible()
    await expect(page.locator('input[type="hidden"][name="from"]')).not.toHaveValue('')
    await expect(save).toBeDisabled()

    await page.locator('#repetition-name').fill('Essai')
    await expect(save).toBeEnabled()
    await expect(page.getByText('1 modification non enregistrée')).toBeVisible()
    await page.getByRole('link', { name: 'Annuler' }).click()
    await expect(page).toHaveURL(OPEN_URL_RE)
  })

  // A type has no day or hours of its own: its panel says which repetitions it has, and opens them.
  test('is reached from a type that comes back, in Réglages', async ({ page }) => {
    await page.goto('/settings/templates')
    await page.waitForLoadState('networkidle')
    const row = page.getByRole('row').filter({ hasText: TYPE_HOURS_RE }).first()
    if ((await row.count()) === 0) test.skip()
    await row.getByRole('link').click()
    await page.getByRole('region', { name: 'Récurrences' }).getByRole('link', { name: 'Voir' }).click()
    await expect(page).toHaveURL(KIND_URL_RE)
    await expect(page.getByRole('heading', { level: 1, name: 'Évènements récurrents' })).toBeVisible()
  })
})
