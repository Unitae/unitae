import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import type { StudentSlip } from '~/features/events/model/student-slip'
import * as m from '~/i18n/paraglide/messages'
import { PdfDemoMark } from '~/shared/ui/pdf-demo-mark'
import { PDF_FONT_FAMILY, PDF_SERIF_FAMILY, registerPdfFonts } from '~/shared/ui/pdf-fonts'
import { sanitizeText } from '~/shared/utils/sanitize-text'

registerPdfFonts()

// The S-89 form's own size, in points: the page of a slip alone, and one place on the A4 sheet (StudentSlipsDocument).
export const SLIP_WIDTH = 240.9
export const SLIP_HEIGHT = 320.3

/** The size of what the form's fields hold. */
const VALUE_SIZE = 10

const wholeWords = (word: string) => [word]

interface StudentSlipDocumentProps {
  slip: StudentSlip
}

/** One S-89 slip on a page of the card's own size. */
export function StudentSlipDocument({ slip }: StudentSlipDocumentProps) {
  return (
    <Document>
      <Page size={[SLIP_WIDTH, SLIP_HEIGHT]}>
        <StudentSlipCard slip={slip} />
        <PdfDemoMark />
      </Page>
    </Document>
  )
}

/** The S-89 assignment slip: the form's fields filled in, its boxes ticked, its printed texts in the reader's language. */
export function StudentSlipCard({ slip }: StudentSlipDocumentProps) {
  const rooms = [m.slip_room_main(), m.slip_room_second(), m.slip_room_third()]

  return (
    <View style={styles.card}>
      <Text style={styles.title} hyphenationCallback={wholeWords}>
        {m.slip_title_line_1()}
      </Text>
      <Text style={styles.title} hyphenationCallback={wholeWords}>
        {m.slip_title_line_2()}
      </Text>

      <Field label={m.slip_name_label()} value={slip.name} size={nameSize(slip.name)} />
      <Field label={m.slip_assistant_label()} value={slip.assistant} size={nameSize(slip.assistant)} />
      <Field label={m.slip_date_label()} value={slip.date} />
      <Field label={m.slip_part_label()} value={slip.partNumber == null ? null : String(slip.partNumber)} />

      <Text style={styles.roomsLabel} hyphenationCallback={wholeWords}>
        {m.slip_rooms_label()}
      </Text>
      {rooms.map((label, index) => (
        <View key={label} style={styles.roomRow}>
          <View style={styles.box}>{slip.room === index && <View style={styles.tick} />}</View>
          <Text style={styles.roomText} hyphenationCallback={wholeWords}>
            {label}
          </Text>
        </View>
      ))}

      <Text style={styles.note} hyphenationCallback={wholeWords}>
        <Text style={styles.bold}>{sanitizeText(m.slip_note_label())} </Text>
        {emphasised(m.slip_note_body())}
      </Text>

      <Text style={styles.code}>{m.slip_form_code()}</Text>
    </View>
  )
}

/**
 * A name past 30 letters is set smaller, to stay on its line: a second one would push the note over the form's code,
 * the card's height being fixed.
 */
function nameSize(name: string | null): number {
  return Math.max(6.5, Math.min(VALUE_SIZE, (30 * VALUE_SIZE) / (name?.length || 1)))
}

function Field({ label, value, size = VALUE_SIZE }: { label: string; value: string | null; size?: number }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label} hyphenationCallback={wholeWords}>
        {label}
      </Text>
      <View style={styles.line}>
        <Text style={[styles.value, { fontSize: size }]} hyphenationCallback={wholeWords}>
          {value == null ? '' : sanitizeText(value)}
        </Text>
      </View>
    </View>
  )
}

/** A text where « *…* » marks what the form sets in italics: the titles of the books it names. */
function emphasised(text: string) {
  return sanitizeText(text)
    .split('*')
    .map((segment, index) => (
      <Text key={`${segment}`} style={index % 2 === 1 ? styles.italic : undefined}>
        {segment}
      </Text>
    ))
}

const styles = StyleSheet.create({
  card: {
    width: SLIP_WIDTH,
    height: SLIP_HEIGHT,
    paddingTop: 16,
    paddingBottom: 16,
    paddingHorizontal: 18,
    fontFamily: PDF_FONT_FAMILY,
    color: '#000000',
  },
  title: {
    fontSize: 10.5,
    fontWeight: 'bold',
    textAlign: 'center',
    lineHeight: 1.25,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: 9,
  },
  label: {
    fontSize: 10.5,
    fontWeight: 'bold',
    marginRight: 4,
    flexShrink: 0,
  },
  line: {
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 0,
    borderBottomWidth: 0.8,
    borderBottomStyle: 'dashed',
    borderBottomColor: '#000000',
    minHeight: 14,
    justifyContent: 'flex-end',
    alignItems: 'flex-start',
  },
  value: {
    fontFamily: PDF_SERIF_FAMILY,
    width: '100%',
    textAlign: 'left',
  },
  roomsLabel: {
    fontSize: 10.5,
    fontWeight: 'bold',
    marginTop: 14,
    marginBottom: 4,
  },
  roomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 8,
    marginTop: 3,
  },
  box: {
    width: 8,
    height: 8,
    borderWidth: 0.8,
    borderColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  tick: {
    width: 4,
    height: 4,
    backgroundColor: '#000000',
  },
  roomText: {
    fontSize: 10,
  },
  note: {
    fontSize: 8.5,
    lineHeight: 1.3,
    marginTop: 14,
  },
  bold: {
    fontWeight: 'bold',
  },
  italic: {
    fontStyle: 'italic',
  },
  code: {
    position: 'absolute',
    left: 18,
    bottom: 12,
    fontSize: 6.5,
  },
})
