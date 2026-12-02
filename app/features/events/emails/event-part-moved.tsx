import * as m from '~/i18n/paraglide/messages'
import { EmailButton, EmailLayout, EmailText } from '~/shared/emails/EmailLayout'

/** A repetition's change moved published assignments (D67): one person's, each from the date it had to the one it has. */
export default function ProgrammeAssignmentMoved({
  email = 'test@email.com',
  firstname = 'Jean',
  eventName = 'Réunion de semaine',
  eventDate = 'chaque mercredi à 19:30, à partir du 9 déc.',
  moves = [{ id: '1', assignment: 'Perles spirituelles', before: 'jeu. 10 déc. 19:00', after: 'mer. 9 déc. 19:30' }],
  link = '/board',
  baseUrl = 'https://unitae.example.com',
  platformName = 'Unitae',
}: {
  email: string
  firstname?: string
  eventName: string
  eventDate: string
  moves: { id: string; assignment: string; before: string; after: string }[]
  link: string
  baseUrl?: string
  platformName?: string
}) {
  return (
    <EmailLayout
      preview={m.email_programme_moved_preview()}
      heading={m.email_programme_moved_heading()}
      footer={m.email_programme_assigned_footer({ email })}
      platformName={platformName}
    >
      <EmailText>{m.email_programme_assigned_greeting({ name: firstname ?? email })}</EmailText>
      <EmailText>{m.email_programme_moved_body({ eventName, eventDate })}</EmailText>
      {moves.map(move => (
        <EmailText key={move.id}>
          <strong>{move.assignment}</strong>
          <br />
          {m.email_programme_moved_line({ before: move.before, after: move.after })}
        </EmailText>
      ))}
      <EmailButton href={`${baseUrl}${link}`}>{m.email_programme_assigned_button()}</EmailButton>
      <EmailText>{m.email_programme_assigned_regards()}</EmailText>
      <EmailText>{m.email_programme_assigned_team({ platformName })}</EmailText>
    </EmailLayout>
  )
}
