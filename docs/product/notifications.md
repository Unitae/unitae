# Notifications

Unitae sends email notifications to keep congregation members informed about events that concern them. Notifications are delivered asynchronously and can be configured per user.

## Notification Types

| Type                         | Trigger                                                                          | Recipients                        | Delay                                                               |
| ---------------------------- | -------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------- |
| **New document on board**    | A document is uploaded to the display board                                      | Members with Board Validator      | 10 minutes                                                          |
| **Document updated**         | A document is edited by a non-validator                                          | Members with Board Validator      | 10 minutes                                                          |
| **Document deletion**        | A document is removed from the board                                             | Members with Board Validator      | Instant (cancels pending "new document" or "updated" notifications) |
| **Document expiring soon**   | Board documents are approaching their visibility end date                        | Members with Board Validator      | Instant                                                             |
| **Open data sync completed** | The open-data import finishes                                                    | The member who triggered the sync | Instant                                                             |
| **Programme assignment**     | A person is assigned to a part or a duty of a published schedule, or a group's duty is published | The assigned person; for a group, its overseer and assistant | 30 minutes                                                          |
| **Programme un-assignment**  | A person is removed from a part or a duty of a published schedule, or a schedule is withdrawn | The un-assigned person | Instant (cancels a pending "assignment" if not yet sent)            |
| **Assignments cancelled**    | A repetition is stopped, or an event type is deleted                              | Each person losing published assignments | Instant, one e-mail per person                                      |

All types respect user notification preferences and can be individually toggled off.

### Drafts don't notify

A schedule starts as a [draft](events.md#schedules). While a schedule is a draft, adding, editing or removing an assignment on it
sends **no email**: it is still being built. When the programme manager publishes the schedule, one assignment notification
goes to each current assignee. Publishing a schedule tells only its own assignees; the other schedules of the same event stay
silent.

Meetings made by a repetition follow the same rule. Their duties are published when the repetition fills them entirely, and
each person the repetition names is told once, when it is saved. A change to a repetition tells the people who gain or lose a
published assignment, and nobody else.

The 30-minute delay on assignment notifications is a **safety net** for accidental publishing: a manager who publishes the
wrong schedule has 30 minutes to withdraw it before any email leaves. Withdrawing cancels the pending emails. People who already
received a notification keep it: Unitae doesn't send a follow-up "never mind" email.

When a repetition is stopped, or an event type is deleted, each person who loses published assignments receives a single
"assignments cancelled" email with the dates concerned. Nothing is sent when a repetition's end is moved or removed.

## How Debouncing Works

Some notification types have a debounce window. When a triggering event occurs, the notification is not sent immediately — it is held for the configured delay. If multiple similar events happen within that window (e.g., several documents uploaded in quick succession), they are grouped into a single digest email instead of flooding the recipient's inbox.

For example, if three documents are uploaded within 10 minutes, the board validator receives one email listing all three — not three separate emails.

## Cancellation

Some actions cancel pending notifications. When a document is deleted shortly after being uploaded, the pending "new document" notification is cancelled rather than sending a confusing email about a document that no longer exists.

## Notification Preferences

Users manage their notification preferences in **My account → Notifications**, which lists only the emails that can reach them: board notifications for those who receive board reviews, sync notifications for those allowed to start a sync, programme notifications for accounts linked to a publisher record. Each notification type is switched on or off on its own, and saved at once. Sign-in emails (forgotten password, address check) are always sent.

Users with a notification type disabled are skipped — no email is sent.

## Email Delivery

Notifications are delivered by email. Each email is rendered in its recipient's language (the one they chose in My account → Preferences, otherwise the congregation's) and sent from the congregation's configured sender address. Self-hosters configure the email provider during setup; managed-hosting users do not need to configure anything.

## Self-hosting requirements

Debounced notifications need a recurring task to be set up on the server, otherwise emails would never be sent. Self-hosters: see [Cron Jobs](../self-hosting/cron-jobs.md) for the schedule and [Environment Variables](../self-hosting/environment-variables.md) for the email-provider configuration.

## Related

- [Display Board](display-board.md) — Board-related notifications
- [Cron Jobs](../self-hosting/cron-jobs.md) — Required cron setup for notification delivery
- [Notification System Architecture](../development/notifications.md) — Technical details for contributors
