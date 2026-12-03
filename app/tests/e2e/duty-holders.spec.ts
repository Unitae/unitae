import { expect, test } from '@playwright/test'
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, login } from './helpers/auth'
import { farTuesday, gotoMeeting, openMeeting } from './helpers/programmes'

// A service given to a text (spec D13, D61): allowed on the meeting's own schedule, written in the picker, shown on the
// meeting, and taken back. Nothing is published, so nobody is told; a group is the same path, with its groups listed.

const DUTY = 'Estrade'
const WRITE_RE = /^Écrire un texte/

test.describe('A service given to a group or a text', () => {
  test.beforeEach(async ({ page }) => {
    const loggedIn = await login(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD)
    if (!loggedIn) test.skip()
  })

  test('is allowed on the schedule, written, shown and taken back', async ({ page }) => {
    const text = `Assemblée voisine ${Date.now() % 1_000_000}`
    const eventId = await openMeeting(page, farTuesday(1200))
    await gotoMeeting(page, eventId)

    await page.getByRole('link', { name: 'Modifier le planning' }).last().click()
    await page.getByRole('button', { name: `Modifier ${DUTY}`, exact: true }).click()
    const form = page.getByRole('complementary')
    const allows = form.getByRole('checkbox', { name: 'Un texte libre' })
    // A rerun may open a meeting it already changed.
    if (!(await allows.isChecked())) await allows.click()
    await form.getByRole('button', { name: 'Enregistrer', exact: true }).click()
    await expect(form).toBeHidden()
    await expect(page.getByText('Texte libre')).toBeVisible()

    await gotoMeeting(page, eventId)
    await page.getByRole('button', { name: `Attribuer ${DUTY}`, exact: true }).click()
    const panel = page.getByRole('complementary')
    const field = panel.getByRole('textbox', { name: 'Texte' })
    const list = panel.getByRole('button', { name: 'Confié à' })
    await expect(field.or(list)).toBeVisible()
    if (await list.isVisible()) {
      await list.click()
      await page.getByRole('option', { name: WRITE_RE }).click()
    }
    await field.fill(text)
    await panel.getByRole('button', { name: 'Enregistrer', exact: true }).click()
    await expect(panel).toBeHidden()
    const row = page.getByRole('row').filter({ hasText: DUTY })
    await expect(row.getByText(text)).toBeVisible()

    await row.hover()
    await row.getByRole('button', { name: `Retirer l’attribution de ${DUTY}`, exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(text)
    await dialog.getByRole('button', { name: 'Confirmer' }).click()
    await expect(row.getByText('À pourvoir')).toBeVisible()
  })
})
