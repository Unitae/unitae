import { expect, type Page, test } from '@playwright/test'
import { E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, login } from './helpers/auth'

// The look chosen for a board document on its edit page is the one its viewer shows. Runs against
// whatever the environment was seeded with: it skips without a dynamic document, and puts the
// document's look back as it found it.

const DYNAMIC_EDIT_LINK = 'a[href^="/board/dynamic/"][href$="/edit"]'
const DOCUMENT_ID = /\/board\/dynamic\/(\d+)\/edit/
const SAVE_BUTTON = /^(Enregistrer|Save)$/i

async function checkedValue(page: Page, name: string): Promise<string | null> {
  // The accent is a row of native radios (swatches); the other choices are radio buttons.
  const native = page.locator(`input[type="radio"][id^="appearance-${name}-"]:checked`)
  if ((await native.count()) > 0) return (await native.getAttribute('value')) ?? null
  const checked = page.locator(`button[role="radio"][id^="appearance-${name}-"][data-state="checked"]`)
  if ((await checked.count()) === 0) return null
  return (await checked.getAttribute('value')) ?? null
}

async function choose(page: Page, choices: Record<string, string | null>) {
  for (const [name, value] of Object.entries(choices)) {
    // `force`: a swatch's radio is visually hidden behind its colour.
    if (value) await page.locator(`#appearance-${name}-${value}`).check({ force: true })
  }
  // The save bar shows only once something changed: choosing what is already saved leaves nothing to save.
  const save = page.getByRole('button', { name: SAVE_BUTTON })
  const changed = await save
    .waitFor({ state: 'visible', timeout: 3000 })
    .then(() => true)
    .catch(() => false)
  if (!changed) return
  // Wait for the save itself: an idle page would not wait for « networkidle ».
  const saved = page.waitForResponse(response => response.request().method() === 'POST')
  await save.click()
  await saved
}

const TYPEFACES = ['Fira Sans', 'Atkinson Hyperlegible', 'Source Serif 4']
const FACES = ['normal 400', 'normal 700', 'italic 400']

// The computed style names a typeface even when none was loaded, so ask the browser for each face. It answers with the
// nearest one it has, hence the comparison; a page without the stylesheet has none.
async function expectTypefacesToLoad(page: Page) {
  const wanted = TYPEFACES.flatMap(family => FACES.map(face => ({ family, face })))
  const loaded = await page.evaluate(async faces => {
    const found: string[] = []
    for (const { family, face } of faces) {
      for (const { style, weight, status } of await document.fonts.load(`${face} 1em "${family}"`)) {
        found.push(`${family} ${style} ${weight} ${status}`)
      }
    }
    return found
  }, wanted)
  expect(loaded).toEqual(wanted.map(({ family, face }) => `${family} ${face} loaded`))
}

test.describe('board document appearance', () => {
  test.beforeEach(async ({ page }) => {
    const loggedIn = await login(page, E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD)
    test.skip(!loggedIn, 'no seeded account to log in with')
  })

  test('the viewer shows a document in the typeface and layout chosen for it', async ({ page }) => {
    await page.goto('/board/documents')
    const edit = page.locator(DYNAMIC_EDIT_LINK)
    test.skip((await edit.count()) === 0, 'no dynamic document to style')
    const href = (await edit.first().getAttribute('href')) ?? ''
    const id = DOCUMENT_ID.exec(href)?.[1]

    await page.goto(href)
    await expectTypefacesToLoad(page)
    const original = {
      typeface: await checkedValue(page, 'typeface'),
      accent: await checkedValue(page, 'accent'),
      layout: await checkedValue(page, 'layout'),
    }
    // A document with a single layout (the programme) offers no choice of layout.
    const layouts = page.locator('button[role="radio"][id^="appearance-layout-"]')
    const layout = (await layouts.count()) > 1 ? await layouts.last().getAttribute('value') : null

    await choose(page, { typeface: 'serif', accent: 'black', layout })
    try {
      await page.goto(`/board/dynamic/${id}/viewer`)
      const sheet = page.locator('[data-board-sheet]')
      expect(await sheet.evaluate(element => getComputedStyle(element).fontFamily)).toContain('Source Serif 4')
      await expectTypefacesToLoad(page)
      if (layout) await expect(sheet).toHaveAttribute('data-layout', layout)
    } finally {
      await page.goto(href)
      await choose(page, original)
    }
  })

  test('the page for a new document loads the typefaces it offers', async ({ page }) => {
    await page.goto('/board/documents/new-dynamic')
    await expectTypefacesToLoad(page)
  })
})
