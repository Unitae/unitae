import { Document, Page, Polygon, StyleSheet, Svg, Text, View } from '@react-pdf/renderer'
import type { Member, PublisherActivity } from '~/database/generated/client'
import { type EnrolmentPeriod, standingTypeFromEnrolments } from '~/features/publishers/model/pioneer-enrolment'
import { buildServiceYearActivityRows } from '~/features/publishers/model/service-year-activity-rows'
import * as m from '~/i18n/paraglide/messages'
import { getLocale } from '~/i18n/paraglide/runtime'
import { PublisherType } from '~/shared/types/publisher-type'
import { PdfDemoMark } from '~/shared/ui/pdf-demo-mark'
import { PDF_FONT_FAMILY, PDF_SERIF_FAMILY, registerPdfFonts } from '~/shared/ui/pdf-fonts'

registerPdfFonts()

interface PublisherActivityDocumentProps {
  publisher: Member & { activities: PublisherActivity[]; pioneerEnrolments: EnrolmentPeriod[] }
  // Start year of the service year to print (2024 for 2024-2025). Reports outside it are ignored.
  serviceYear: number
}

export function PublisherActivityDocument({ publisher, serviceYear }: PublisherActivityDocumentProps) {
  // The pioneer boxes reflect the member's standing status, which is their ongoing stint.
  const standingType = standingTypeFromEnrolments(publisher.pioneerEnrolments)
  const activities = buildServiceYearActivityRows(publisher.activities, serviceYear)
  const totalHours = activities.reduce((acc, activity) => acc + (activity.hours ?? 0), 0)

  return (
    <Document>
      <Page size={'A4'} orientation="portrait" style={{ padding: 20, fontFamily: PDF_FONT_FAMILY }}>
        <Text style={styles.title}>{m.activity_pdf_title()}</Text>
        <Text style={[styles.text]}>
          <Text style={styles.label}>{m.activity_pdf_name_label()}</Text> {publisher.firstname} {publisher.lastname}
        </Text>
        <View style={styles.containerCols}>
          <View style={[styles.column, { flexGrow: 3, flexBasis: '50%' }]}>
            <Text style={[styles.text]}>
              <Text style={styles.label}>{m.activity_pdf_birth_date_label()}</Text>{' '}
              {publisher.birthDate?.toLocaleDateString(getLocale(), {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
              })}
            </Text>
            <Text style={[styles.text]}>
              <Text style={styles.label}>{m.activity_pdf_baptism_date_label()}</Text>{' '}
              {publisher.baptismDate?.toLocaleDateString(getLocale(), {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
              })}
            </Text>
          </View>
          <View style={[styles.column, { flexGrow: 1 }]}>
            <View style={styles.containerLabel}>
              <Checkbox checked={publisher.isMale === true} />
              <Text style={styles.label}>{m.activity_pdf_male()}</Text>
            </View>
            <View style={styles.containerLabel}>
              <Checkbox checked={publisher.isAnointed === false} />
              <Text style={styles.label}>{m.activity_pdf_other_sheep()}</Text>
            </View>
          </View>
          <View style={[styles.column, { flexGrow: 1 }]}>
            <View style={styles.containerLabel}>
              <Checkbox checked={publisher.isMale === false} />
              <Text style={styles.label}>{m.activity_pdf_female()}</Text>
            </View>
            <View style={styles.containerLabel}>
              <Checkbox checked={publisher.isAnointed === true} />
              <Text style={styles.label}>{m.activity_pdf_anointed()}</Text>
            </View>
          </View>
        </View>
        <View style={[styles.checkboxLine, { marginTop: 5 }]}>
          <View style={styles.containerLabel}>
            <Checkbox checked={publisher.isHelder === true} />
            <Text style={styles.label}>{m.activity_pdf_elder()}</Text>
          </View>
          <View style={styles.containerLabel}>
            <Checkbox checked={publisher.isServant === true} />
            <Text style={styles.label}>{m.activity_pdf_servant()}</Text>
          </View>
          <View style={styles.containerLabel}>
            <Checkbox checked={standingType === PublisherType.PionnierPermanant} />
            <Text style={styles.label}>{m.activity_pdf_permanent_pioneer()}</Text>
          </View>
          <View style={styles.containerLabel}>
            <Checkbox checked={standingType === PublisherType.PionnierSpecial} />
            <Text style={styles.label}>{m.activity_pdf_special_pioneer()}</Text>
          </View>
        </View>
        <View style={styles.checkboxLine}>
          <View style={styles.containerLabel}>
            <Checkbox checked={standingType === PublisherType.Missionnaire} />
            <Text style={styles.label}>{m.activity_pdf_missionary()}</Text>
          </View>
        </View>

        <Table>
          <TableRow>
            <TableHeaderCell>
              <Text style={styles.label}>{m.activity_pdf_service_year()}</Text>
              <Text style={styles.label}>{m.activity_pdf_service_year_of()}</Text>
              <Text style={{ fontSize: 12 }}>
                {serviceYear} - {serviceYear + 1}
              </Text>
            </TableHeaderCell>
            <TableHeaderCell width={'15%'}>
              <Text style={styles.label}>{m.activity_pdf_participated()}</Text>
              <Text style={styles.label}>{m.activity_pdf_participated_preaching()}</Text>
            </TableHeaderCell>
            <TableHeaderCell width={'10%'}>
              <Text style={styles.label}>{m.activity_pdf_bible_studies()}</Text>
              <Text style={styles.label}>{m.activity_pdf_bible_studies_label()}</Text>
            </TableHeaderCell>
            <TableHeaderCell width={'10%'}>
              <Text style={styles.label}>{m.activity_pdf_auxiliary_pioneer()}</Text>
              <Text style={styles.label}>{m.activity_pdf_auxiliary_pioneer_label()}</Text>
            </TableHeaderCell>
            <TableHeaderCell width={'10%'}>
              <Text style={styles.label}>{m.activity_pdf_hours()}</Text>
              <Text style={{ fontSize: 9 }}>{m.activity_pdf_hours_note()}</Text>
            </TableHeaderCell>
            <TableHeaderCell width={'30%'} borderRight={true}>
              <Text style={styles.label}>{m.activity_pdf_observations()}</Text>
            </TableHeaderCell>
          </TableRow>

          {activities.map(activity => {
            const month = new Date(activity.year, activity.month).toLocaleDateString(getLocale(), { month: 'long' })

            return (
              <TableRow key={activity.month}>
                <TableCell alignLeft={true}>
                  <Text style={{ fontSize: 10 }}>{month}</Text>
                </TableCell>
                <TableCell width={'15%'}>
                  <Checkbox checked={activity.isPublisher === true} />
                </TableCell>
                <TableCell width={'10%'}>
                  <Text style={[styles.text, { fontSize: 10 }]}>{activity.studies}</Text>
                </TableCell>
                <TableCell width={'10%'}>
                  <Checkbox checked={activity.type === PublisherType.PionnierAuxiliaires} />
                </TableCell>
                <TableCell width={'10%'}>
                  <Text style={[styles.text, { fontSize: 10 }]}>
                    {activity.type === PublisherType.Normal ? '' : activity.hours}
                  </Text>
                </TableCell>
                <TableCell width={'30%'} borderRight={true}>
                  <Text style={[styles.text, { fontSize: 10 }]}>{activity.remarks}</Text>
                </TableCell>
              </TableRow>
            )
          })}

          <TableRow>
            <View style={{ width: '15%', flexGrow: 1, alignItems: 'center', justifyContent: 'center' }} />
            <View style={{ width: '15%', flexGrow: 1, alignItems: 'center', justifyContent: 'center' }} />
            <View style={{ width: '10%', flexGrow: 1, alignItems: 'center', justifyContent: 'center' }} />
            <View style={{ width: '10%', flexGrow: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={styles.label}>{m.activity_pdf_total()}</Text>
            </View>
            <TableCell width={'10%'}>
              <Text style={[styles.text, { fontSize: 10 }]}>{totalHours}</Text>
            </TableCell>
            <TableCell width={'30%'} borderRight={true}>
              <Text style={[styles.text, { fontSize: 10 }]}> - </Text>
            </TableCell>
          </TableRow>
        </Table>

        <View style={{ position: 'absolute', bottom: 20, left: 20, right: 20 }}>
          <Text style={{ fontSize: 9 }}>{m.activity_pdf_form_name()}</Text>
        </View>
        <PdfDemoMark />
      </Page>
    </Document>
  )
}

const styles = StyleSheet.create({
  title: {
    fontSize: 16,
    textAlign: 'center',
    fontFamily: PDF_FONT_FAMILY,
    fontWeight: 'bold',
    marginBottom: 20,
    marginTop: 20,
  },
  label: {
    fontSize: 11,
    fontFamily: PDF_FONT_FAMILY,
    fontWeight: 'bold',
    color: 'black',
  },
  containerLabel: {
    display: 'flex',
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  text: {
    fontSize: 11,
    fontFamily: PDF_SERIF_FAMILY,
  },
  containerCols: {
    display: 'flex',
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 5,
  },
  column: {
    display: 'flex',
    flexDirection: 'column',
    gap: 5,
  },
  checkbox: {
    padding: 0,
    margin: 0,
    height: 10,
    width: 10,
  },
  checkboxLine: {
    display: 'flex',
    flexDirection: 'row',
    gap: 20,
    alignItems: 'center',
  },
})

function Table({ children }: { children: React.ReactNode }) {
  return <View style={{ marginTop: 10, width: '100%' }}>{children}</View>
}

function TableRow({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row' }}>{children}</View>
}

function TableHeaderCell({
  children,
  width = '15%',
  borderLeft = true,
  borderRight = false,
}: {
  children: React.ReactNode
  width?: string
  borderLeft?: boolean
  borderRight?: boolean
}) {
  return (
    <View
      style={{
        borderColor: 'black',
        borderLeftWidth: borderLeft === true ? 1 : 0,
        borderRightWidth: borderRight === true ? 1 : 0,
        borderTopWidth: 1,
        borderBottomWidth: 1,
        borderStyle: 'solid',
        width,
        flexGrow: 1,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {children}
    </View>
  )
}

function TableCell({
  children,
  width = '15%',
  borderLeft = true,
  borderRight = false,
  borderTop = false,
  alignLeft = false,
}: {
  children: React.ReactNode
  width?: string
  borderLeft?: boolean
  borderRight?: boolean
  borderTop?: boolean
  alignLeft?: boolean
}) {
  return (
    <View
      style={{
        borderColor: 'black',
        borderLeftWidth: borderLeft === true ? 1 : 0,
        borderRightWidth: borderRight === true ? 1 : 0,
        borderTopWidth: borderTop === true ? 1 : 0,
        borderBottomWidth: 1,
        borderStyle: 'solid',
        width,
        flexGrow: 1,
        alignItems: alignLeft ? 'flex-start' : 'center',
        justifyContent: 'center',
        padding: 5,
      }}
    >
      {children}
    </View>
  )
}

function Checkbox({ checked }: { checked: boolean }) {
  return (
    <Svg style={styles.checkbox} viewBox="0 0 10 10">
      <Polygon style={{ stroke: 'black', strokeWidth: 2 }} points="0,0 10,0 10,10 0,10" />
      {checked && <Polygon style={{ stroke: 'black', strokeWidth: 2 }} points="4,4 6,4 6,6 4,6" />}
    </Svg>
  )
}
