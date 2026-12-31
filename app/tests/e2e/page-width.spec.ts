import { expect, test } from '@playwright/test'
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, login } from './helpers/auth'

// A list's table is wider than a small window: it scrolls inside its own frame, and the page stays as wide as the
// window. A page that grew with its table hid the end of its top bar, where the main button is.

const LISTS = ['/publishers', '/groups', '/territories', '/territories/buildings']

test.describe('Lists on a narrow window', () => {
  test.use({ viewport: { width: 768, height: 900 } })

  for (const path of LISTS) {
    test(`${path} does not scroll sideways`, async ({ page }) => {
      expect(await login(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD)).toBe(true)
      await page.goto(path)
      await expect(page.locator('main h1')).toBeVisible()

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow).toBeLessThanOrEqual(0)
    })
  }
})
