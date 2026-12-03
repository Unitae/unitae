import * as m from '~/i18n/paraglide/messages'
import { EmailButton, EmailLayout, EmailText } from '~/shared/emails/EmailLayout'

/** A repetition stopped, or an event kind deleted (D67, D78): what one person no longer has, the repetition first. */
export default function ProgrammeAssignmentsCancelled({
  email = 'test@email.com',
  firstname = 'Jean',
  eventName = 'Réunion pour la prédication',
  stopped = [{ ruleId: 1, when: 'chaque mercredi à 9:30', duties: 'Conducteur', lastDay: '8 déc.' }],
  assignments = [{ id: '1', assignment: 'Micros', date: 'mer. 16 déc. 9:30' }],
  link = '/board',
  baseUrl = 'https://unitae.example.com',
  platformName = 'Unitae',
}: {
  email: string
  firstname?: string
  eventName: string
  stopped: { ruleId: number; when: string; duties: string; lastDay: string | null }[]
  assignments: { id: string; assignment: string; date: string }[]
  link: string
  baseUrl?: string
  platformName?: string
}) {
  return (
    <EmailLayout
      preview={m.email_programme_cancelled_preview()}
      heading={m.email_programme_cancelled_heading()}
      footer={m.email_programme_assigned_footer({ email })}
      platformName={platformName}
    >
      <EmailText>{m.email_programme_assigned_greeting({ name: firstname ?? email })}</EmailText>
      {stopped.map(({ ruleId, when, duties, lastDay }) => (
        <EmailText key={ruleId}>
          {lastDay == null
            ? m.email_programme_cancelled_never({ eventName, when })
            : m.email_programme_cancelled_stopped({ eventName, when, lastDay })}
          <br />
          <strong>{m.email_programme_cancelled_duties({ duties })}</strong>
        </EmailText>
      ))}
      {assignments.length > 0 && <EmailText>{m.email_programme_cancelled_body({ eventName })}</EmailText>}
      {assignments.map(each => (
        <EmailText key={each.id}>
          <strong>{each.assignment}</strong>
          <br />
          {each.date}
        </EmailText>
      ))}
      <EmailButton href={`${baseUrl}${link}`}>{m.email_programme_assigned_button()}</EmailButton>
      <EmailText>{m.email_programme_assigned_regards()}</EmailText>
      <EmailText>{m.email_programme_assigned_team({ platformName })}</EmailText>
    </EmailLayout>
  )
}
