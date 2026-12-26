import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import * as m from '~/i18n/paraglide/messages'
import { ReadNotice } from './SpeakerListUpdateScreen'
import type { ReadState } from './use-speaker-list-update'

const notice = (read: ReadState) => renderToStaticMarkup(createElement(ReadNotice, { read }))
const READ: ReadState = {
  kind: 'read',
  count: 3,
  drawn: true,
  imageFailed: false,
  fromImage: false,
  doubtful: [],
}

describe('ReadNotice', () => {
  it('says the reading failed, not that the PDF cannot be read', () => {
    expect(notice({ kind: 'scanned', imageFailed: true })).toContain(m.external_speakers_update_image_failed())
    // Rows were read from the text: the drawn part is missing because of the reading, too.
    expect(notice({ ...READ, imageFailed: true })).toContain(m.external_speakers_update_image_failed())
  })

  it('blames the PDF when its picture was read and gave nothing', () => {
    expect(notice({ kind: 'scanned', imageFailed: false })).toContain(m.external_speakers_update_scanned())
    expect(notice(READ)).toContain(m.external_speakers_update_drawn())
  })
})
