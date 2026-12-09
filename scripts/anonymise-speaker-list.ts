#!/usr/bin/env tsx
// Makes a test-bench fixture for the external speakers list import from a real list, on the machine that holds it:
// the PDF's layout (every text box and drawn shape, positions untouched) and its expected read, both anonymised with
// the same table (see speaker-list-anonymiser.ts). Refuses to write when a replaced value is still readable.
// Real lists and their expected reads never enter the repository: only the fixture does, once reviewed.
//
// Usage:
//   ANONYMISE_SALT=<secret> tsx scripts/anonymise-speaker-list.ts <list.pdf> <expected.json> <shape> <fixture.json>
//
// <expected.json> is an ExpectedRead (app/tests/helpers/speaker-list-score.ts) written against the real list. Keep the
// salt to yourself: with it, the replacements could be checked against guesses.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import '../app/shared/ui/pdf/pdf-upsert-shim'
import { layoutLines, type PdfPageLayout, readPdfLayout } from '../app/shared/utils/pdf-layout'
import type { ExpectedContact, ExpectedRead, ExpectedSpeaker } from '../app/tests/helpers/speaker-list-score'
import { type Anonymiser, createAnonymiser, findLeaks } from './speaker-list-anonymiser'

const STANDARD_FONTS = `${join(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts')}/`

async function readLayout(path: string): Promise<PdfPageLayout[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({
    data: new Uint8Array(readFileSync(path)),
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl: STANDARD_FONTS,
    verbosity: 0,
  })
  try {
    return await readPdfLayout(await task.promise, pdfjs.OPS)
  } finally {
    await task.destroy()
  }
}

function anonymiseExpected(expected: ExpectedRead, anonymiser: Anonymiser): ExpectedRead {
  const speaker = (each: ExpectedSpeaker): ExpectedSpeaker => ({
    name: anonymiser.text(each.name),
    phones: each.phones.map(anonymiser.text),
    emails: each.emails.map(anonymiser.text),
    talks: each.talks,
  })
  const contact = (each: ExpectedContact | undefined): ExpectedContact | undefined =>
    each && {
      name: anonymiser.text(each.name),
      phones: each.phones.map(anonymiser.text),
      emails: each.emails.map(anonymiser.text),
    }
  return {
    speakers: expected.speakers.map(speaker),
    contacts: {
      ...(expected.contacts.responsible ? { responsible: contact(expected.contacts.responsible) } : {}),
      ...(expected.contacts.coordinator ? { coordinator: contact(expected.contacts.coordinator) } : {}),
    },
  }
}

async function main() {
  const [pdfPath, expectedPath, shape, outPath] = process.argv.slice(2)
  const salt = process.env.ANONYMISE_SALT ?? ''
  if (!pdfPath || !expectedPath || !shape || !outPath || salt.length < 16) {
    process.stderr.write(
      'Usage: ANONYMISE_SALT=<16+ characters> tsx scripts/anonymise-speaker-list.ts <pdf> <expected> <shape> <out>\n',
    )
    process.exit(2)
  }
  const anonymiser = createAnonymiser(salt)
  const pages = (await readLayout(pdfPath)).map(page => ({
    ...page,
    boxes: page.boxes.map(box => ({ ...box, text: anonymiser.text(box.text) })),
  }))
  const expected = anonymiseExpected(JSON.parse(readFileSync(expectedPath, 'utf8')) as ExpectedRead, anonymiser)
  const fixture = { shape, pages, expected }

  const lines = layoutLines(pages)
  const leaks = findLeaks(`${JSON.stringify(fixture)}\n${lines.join('\n')}`, anonymiser.secrets())
  if (leaks.length > 0) {
    process.stderr.write(`Still readable, nothing written: ${leaks.join(', ')}. Check how the PDF splits them.\n`)
    process.exit(1)
  }
  writeFileSync(outPath, `${JSON.stringify(fixture)}\n`)
  // For the review before committing: the fixture as the import reads it today.
  process.stdout.write(`${lines.join('\n')}\n`)
}

await main()
