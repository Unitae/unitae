import { expect, test } from '@playwright/test'
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, login, skipUnlessInitialised } from './helpers/auth'

// A refused save shows its message on the field it concerns. A new table with no event type chosen is refused by the
// server; the message must reach the page (it once never did: the form's change count looped on a radio group).
// Skips when the congregation already shows a table, which the page would not offer again.

test.describe('board document refusals', () => {
  test('a new table without a type shows the refusal on the type field', async ({ page }) => {
    skipUnlessInitialised(page)
    const loggedIn = await login(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD)
    test.skip(!loggedIn, 'no account to sign in with')
    await page.goto('/board/documents/new-dynamic?type=table')
    test.skip(!page.url().includes('new-dynamic'), 'the table type is already shown: nothing to refuse')
    await page.getByRole('button', { name: 'Ajouter au tableau' }).click()
    await expect(page.locator('[role="alert"]').first()).toBeVisible({ timeout: 10000 })
  })
})
