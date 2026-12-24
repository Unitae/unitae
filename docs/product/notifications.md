# Notifications

Unitae sends email notifications to keep congregation members informed about events that concern them. Notifications are delivered asynchronously and can be configured per user.

## Notification Types

| Type                              | Trigger                                                                                                   | Recipients                                                                 | Delay                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **A document is added**           | A document is uploaded to the information board                                                           | People with *Can approve documents and make them visible*                  | 10 minutes                                                           |
| **A document is changed**         | A document is edited by someone who cannot approve documents                                              | People with *Can approve documents and make them visible*                  | 10 minutes                                                           |
| **A document is removed**         | A document is removed from the board                                                                      | People with *Can approve documents and make them visible*                  | Instant (cancels pending "added" or "changed" notifications)         |
| **A document reaches its end date** | A board document's visibility ends within the next 48 hours | People with *Can approve documents and make them visible* | Instant, one e-mail per congregation listing its documents; each document is announced once, by the first daily check that finds it within 48 hours of its end date (one whose announcement could not be recorded may be announced again) |
| **Address sync finished**         | The open-data import finishes                                                                             | The member who started the sync                                            | Instant                                                              |
| **Address sync failed**           | The open-data import fails                                                                                | The member who started the sync                                            | Instant                                                              |
| **You are given a part or a service** | A person is assigned to a part or a duty of a published schedule, or a group's duty is published   | The assigned person; for a group, its group overseer and assistant         | 30 minutes                                                           |
| **A part or a service is taken from you** | A person is removed from a part or a duty of a published schedule | The person who is no longer assigned | Instant (cancels a pending "given" notification if not yet sent) |
| **Your assignments move to another date** | A repetition's change of day or hours moves events whose schedule is published             | Each person whose published assignments move                               | 30 minutes, one e-mail per person                                    |
| **Your assignments are cancelled** | A repetition is stopped, or an event type is deleted                                              | Each person losing published assignments                                   | 30 minutes, one e-mail per person                                    |
| **Reminder of your assignments the next day** | The evening before, from 6:00 PM in the congregation's time zone, for published schedules | Each person with assignments the next day, except those told of them that same day | From 6:00 PM, at the next hourly check plus a few minutes, one notice per person |
| **Reminder of your group's assignments the next day** | The evening before, from 6:00 PM, for a duty a group holds in a published schedule | The group overseer and assistant | From 6:00 PM, at the next hourly check plus a few minutes, one notice per person |
| **A reminder of your territories due back** | Within a week of a territory's due date, from 9:00 AM in the congregation's time zone (most a week before); not for a paused territory, one a campaign returns on its own before its due date, nor one given less than a week before its due date | The publisher holding it (account linked to their publisher record) | From 9:00 AM, at the next hourly check plus a few minutes, one notice per person and due date |
| **End of a campaign: your territories returned** | A campaign that returns its territories at its end ends (the day after its last day, or by hand with **End campaign**) | Each publisher who still had one of its territories (account linked to their publisher record) | Within minutes of the campaign's end (the next notification pass), one notice per person listing their territories |

Every notice also goes to the bell (see [The bell, devices and channels](#the-bell-devices-and-channels)). Each type's e-mail and push can be switched off on its own; the bell always gets it.

### Drafts don't notify

A schedule starts as a [draft](events.md#schedules). While a schedule is a draft, adding, editing or removing an assignment on it
sends **no email**: it is still being built. When the person who publishes the schedule does so, one assignment notification
goes to each current assignee. Publishing a schedule tells only its own assignees; the other schedules of the same event stay
silent.

Meetings made by a repetition follow the same rule. Their duties are published when the repetition fills them entirely, and
each person the repetition names is told once, when it is saved. A change to a repetition tells the people who gain or lose a
published assignment, and nobody else.

The 30-minute delay on assignment notifications is a **safety net** for accidental publishing: a person who publishes the
wrong schedule has 30 minutes to withdraw it before any email leaves. Withdrawing a schedule sends nothing itself. It cancels the emails still
waiting for its assignments, and the evening's reminders still waiting for them, so the people on it are not told of it.
If the schedule is published again the same evening, the people whose reminder was cancelled get no reminder that
evening: the notification of the new publication tells them instead, unless they turned it off.
People who already received a notification keep it: Unitae doesn't send a follow-up "never mind" email.

When a repetition is stopped, or an event type is deleted, each person who loses published assignments receives a single
"assignments cancelled" email with the dates concerned, half an hour later so that a repetition stopped again says it all at once.
Nothing is sent when a repetition's end is moved or removed.

## How Debouncing Works

Some notification types have a debounce window. When a triggering event occurs, the notification is not sent immediately. It is held for the configured delay. If multiple similar events happen within that window (e.g., several documents uploaded in quick succession), they are grouped into a single digest email instead of flooding the recipient's inbox.

For example, if three documents are uploaded within 10 minutes, each person with *Can approve documents and make them visible* receives one email listing all three, not three separate emails.

## Cancellation

Some actions cancel pending notifications. When a document is deleted shortly after being uploaded, the pending "a document is added" notification is cancelled rather than sending a confusing email about a document that no longer exists.

## Notifications and the home page

The **Needs attention** list on the [home page](dashboard.md#needs-attention-and-the-notifications) is not made of notifications. A notification tells that something happened and is kept behind the bell for 90 days, read or not. The list shows what is to be done now: it is worked out again each time the page opens, and an item leaves it once the situation is settled. Neither clears the other: reading a notification leaves the list as it is, and settling an item leaves the notification behind the bell. Where both speak of the same thing they use the same dates: a territory's reminder comes a week before its due day, the day the home page starts showing it as due soon.

## Notification Preferences

Users manage their notification preferences in **My account → Notifications**, which lists only the emails that can reach them: board notifications for those who receive board reviews, sync notifications for those allowed to start a sync, program notifications, territory reminders and campaign returns for accounts linked to a publisher record, group reminders for group overseers and assistants. Each notification type is switched on or off on its own, and saved at once. Sign-in emails (forgotten password, address check) are always sent.

A user who switched off a type's e-mail gets no e-mail for it, and the bell still shows it. A user who switched off its
push gets no device notification for it.

## The bell, devices and channels

Every notice is also kept behind the bell at the top of the screen, whatever the e-mail choice: the list shows the last 90
days, grouped by day, and **Mark all as read** clears the count. The bell is the record of a notice that cannot be
read again later, so it is also where a reader finds one they did not see in their e-mail.

Each type has two switches on **My account → Notifications**, one for **Email** and one for **Push**:

- **Push** sends the notice to the devices of the account. A device gets them once it is turned on there (**Turn on**, and
  the browser asks for its permission). A notice reaches a device only when it is new in the bell, so one notice is pushed once.
- Neither ticked: the notice only arrives in the bell.
- On an iPhone or iPad, devices are only reached from Unitae added to the home screen (iOS 16.4 or later).

**Hide details** (My account → Notifications, "On the lock screen") is one switch for the whole account. When it is on, a
device notification only says "Unitae" and "New notification", with no name of the congregation or of a person. The
bell and the e-mail keep the details, and a tap still opens the notice. It is off by default.

## Email Delivery

Notifications are delivered by email. Each email is rendered in its recipient's language (the one they chose in **My account → Preferences**, otherwise the congregation's) and sent from the congregation's configured sender address. Self-hosters configure the email provider during setup; managed-hosting users do not need to configure anything.

## Self-hosting requirements

Debounced notifications need a recurring task to be set up on the server, otherwise emails would never be sent. The end-date reminders for board documents run from their own scheduled check, listed in the same cron jobs page. Self-hosters: see [Cron Jobs](../self-hosting/cron-jobs.md) for the schedule and [Environment Variables](../self-hosting/environment-variables.md) for the email-provider configuration.

## Related

- [Display Board](display-board.md): board-related notifications
- [Cron Jobs](../self-hosting/cron-jobs.md): required cron setup for notification delivery
- [Notification System Architecture](../development/notifications.md): technical details for contributors
