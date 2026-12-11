import { expect, test } from '@playwright/test'
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, login } from './helpers/auth'
import { farTuesday, openMeeting } from './helpers/programmes'

// "Validate the changes" on a midweek program: the proposal opened with `?cahier=1` closes once validated.
// The workbook is invented here and posted as the browser would post a read PDF; no real workbook is involved.

const VALIDATE_RE = /^Valider les changements$/
const CAHIER_PARAM_RE = /[?&]cahier=1/
const PLANNING_LINK_RE = /^Modifier le planning$/
const ISO_DAY_MS = 86_400_000

/** The Monday of the week a typed `dd/mm/yyyy` day falls in (a Tuesday for the meetings of this suite). */
function mondayBefore(typed: string): string {
  const [day, month, year] = typed.split('/').map(Number)
  const tuesday = Date.UTC(year, month - 1, day)
  return new Date(tuesday - ISO_DAY_MS).toISOString().slice(0, 10)
}

function inventedWeek(start: string) {
  return {
    start,
    reading: 'LIVRE IMAGINAIRE 1-2',
    parts: [
      { number: 1, section: 'treasures', title: 'Gems sample', minutes: 10, kind: 'gems' },
      { number: 2, section: 'treasures', title: 'Treasures sample', minutes: 10, kind: 'talk' },
      { number: 3, section: 'treasures', title: 'Reading sample', minutes: 4, kind: 'bible-reading' },
      { number: 4, section: 'ministry', title: 'Demonstration sample', minutes: 3, kind: 'demonstration' },
      { number: 5, section: 'ministry', title: 'Student talk sample', minutes: 5, kind: 'student-talk' },
      { number: 6, section: 'living', title: 'Living sample', minutes: 15, kind: 'talk' },
      { number: 7, section: 'living', title: 'Living sample two', minutes: 10, kind: 'talk' },
      { number: 8, section: 'living', title: 'Study sample', minutes: 30, kind: 'congregation-bible-study' },
    ],
  }
}

test.describe('Workbook proposal on a midweek programme', () => {
  test.beforeEach(async ({ page }) => {
    const loggedIn = await login(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD)
    if (!loggedIn) test.skip()
  })

  test('validating the proposal closes it', async ({ page }) => {
    const typed = farTuesday()
    const eventId = await openMeeting(page, typed)
    const origin = new URL(page.url()).origin

    const posted = await page.request.post('/programs/workbook', {
      headers: { Origin: origin },
      data: { issue: mondayBefore(typed).slice(0, 7), language: 'fr', weeks: [inventedWeek(mondayBefore(typed))] },
    })
    expect(posted.ok()).toBeTruthy()

    await page.goto(`/programs/events/${eventId}`)
    await page.getByRole('link', { name: PLANNING_LINK_RE }).first().click()
    await page.waitForLoadState('networkidle')
    await page.goto(`${page.url().split('?')[0]}?cahier=1`)
    await page.waitForLoadState('networkidle')
    await expect(page).toHaveURL(CAHIER_PARAM_RE)

    const validate = page.getByRole('button', { name: VALIDATE_RE })
    await expect(validate).toBeVisible()
    await expect(validate).toBeEnabled()
    await validate.click()

    await expect(page).not.toHaveURL(CAHIER_PARAM_RE)
    await expect(page.getByText('Programme rempli avec le cahier.').first()).toBeVisible()
  })
})
