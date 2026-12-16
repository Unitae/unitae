import * as m from '~/i18n/paraglide/messages'
import { EmailButton, EmailLayout, EmailText } from '~/shared/emails/EmailLayout'

const WORDS = {
  assigned: {
    preview: () => m.email_programme_list_assigned_preview(),
    heading: () => m.email_programme_list_assigned_heading(),
    body: (eventName: string | null) =>
      eventName == null
        ? m.email_programme_list_assigned_several()
        : m.email_programme_list_assigned_body({ eventName }),
  },
  reminder: {
    preview: () => m.email_programme_reminder_preview(),
    heading: () => m.email_programme_reminder_heading(),
    body: () => m.email_programme_reminder_body(),
  },
  groupReminder: {
    preview: () => m.email_programme_group_reminder_preview(),
    heading: () => m.email_programme_group_reminder_heading(),
    body: () => m.email_programme_group_reminder_body(),
  },
  unassigned: {
    preview: () => m.email_programme_list_unassigned_preview(),
    heading: () => m.email_programme_list_unassigned_heading(),
    body: (eventName: string | null) =>
      eventName == null
        ? m.email_programme_list_unassigned_several()
        : m.email_programme_list_unassigned_body({ eventName }),
  },
}

/**
 * Several assignments one person is given, or no longer has, at once: those repetitions publish or change. Also the
 * evening reminders listing a person's assignments of the next day (`kind="reminder"`), or their group's
 * (`kind="groupReminder"`).
 */
export default function ProgrammeAssignmentsList({
  kind = 'assigned',
  email = 'test@email.com',
  firstname = 'Jean',
  eventName = 'Réunion pour la prédication',
  assignments = [{ id: '1', assignment: 'Conducteur', date: 'mercredi 16 décembre' }],
  link = '/board',
  baseUrl = 'https://unitae.example.com',
  platformName = 'Unitae',
}: {
  kind: keyof typeof WORDS
  email: string
  firstname?: string
  /** The event they are all of; none when they are of several. */
  eventName: string | null
  assignments: { id: string; assignment: string; date: string }[]
  link: string
  baseUrl?: string
  platformName?: string
}) {
  const words = WORDS[kind]
  return (
    <EmailLayout
      preview={words.preview()}
      heading={words.heading()}
      footer={m.email_programme_assigned_footer({ email })}
      platformName={platformName}
    >
      <EmailText>{m.email_programme_assigned_greeting({ name: firstname ?? email })}</EmailText>
      <EmailText>{words.body(eventName)}</EmailText>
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
