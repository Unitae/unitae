# Security

Unitae is built so that each congregation's data stays private to that congregation, accounts are protected against common attacks, and personal data is handled in line with European data protection rules. This page describes those protections in plain terms; readers who want the technical specifics can follow the cross-links to the contributor documentation.

## Authentication

### Login

Users log in with an email address and password. The session is stored in a secure browser cookie that JavaScript on the page cannot read.

- **Session lifetime** — 1 hour in production, 8 hours in local development.

### Two-factor authentication (2FA)

Users can optionally enable time-based one-time password (TOTP) two-step verification in **My account → Security**, using any standard authenticator app. Once enabled, a valid six-digit code is required at each login in addition to the password. An administrator with the right permission can reset a user's 2FA if they lose access to their authenticator.

### Rate limiting

Login attempts are rate-limited to prevent brute-force attacks. The limit is keyed on the **client's IP address** (and a separate instance-wide cap), **never on the target email address** — so no one can lock a specific user out by hammering their email. Password reset requests are limited separately, per email address. Two-factor code checks are also rate-limited per account. On an instance open to several congregations, registrations are limited per IP address and per day.

### Password security

Passwords are securely hashed before being stored — the original password is never written anywhere. Password comparison is performed in a way that does not reveal information through timing.

A user changes their password in **My account → Security**, by typing the current one and the new one twice. Changing it signs out every other device; the device that made the change stays signed in. The same page can sign out the other devices without changing the password (a lost phone, a shared computer).

### Password reset

Users can request a password reset link by email. Reset links are valid for **24 hours** and can only be used once.

### Personal calendar feeds

Each member can subscribe a calendar app to their personal assignments via a private URL (see [Calendar Feed](calendar-feed.md)). The URL contains a per-user secret token; the feed gives read-only access to the user's own assignments, absences and the private events they are in the audience of, and nothing else. The user can revoke the URL at any time, which immediately stops the feed for any app subscribed to it.

## Data isolation between congregations

A user in one congregation can never see data from another congregation. Unitae enforces this at the database level — not just in the user interface — so an application bug cannot accidentally leak data across congregations.

Uploaded files (board PDFs, territory cards) are stored in separate paths per congregation, with random filenames so that no one can guess at or enumerate file URLs.

## Role-based access control

Access to features is controlled through 48 fine-grained permissions, bundled into roles. Every request is checked — both in the UI (to show or hide elements) and on the server (to enforce access).

See [Roles and Permissions](roles-and-permissions.md) for the full list of permissions and the built-in and custom roles that group them.

## GDPR & data protection

Unitae processes religious affiliation data, classified as special category data under GDPR Article 9. The application includes built-in tools to help comply with European data protection regulations:

- **User data export** — JSON export of all personal data (Articles 15 & 20).
- **User anonymisation** — Replace personal data with non-identifiable values while preserving aggregated reports (Article 17). Anonymisation scrubs both the publisher profile (name, contact, dates, gender) and the linked login (email, password, second factor, roles, sign-in and calendar links, push devices, in-app notifications, the IP address of its consents). Consent records themselves are kept as proof, withdrawn, for two years. The audit log is not rewritten. Activity numbers are kept without an identifying name attached so the congregation can still produce historical statistics.
- **Soft leave (reversible)** — Distinct from anonymisation, you can _Mark as left_ a publisher who has left the congregation. They disappear from publisher-facing lists immediately; their data stays, identity-role assignments are dropped, and any login the person had loses its custom roles. Use this when someone moves away or steps back. If they come back later, _Mark as returned_ clears the leave date and the identity roles are recomputed from their still-intact flags (management roles previously on the linked login are NOT auto-restored — re-grant them manually). Anonymise later if you decide to permanently erase identifying information.
- **Consent gate** — Users must explicitly consent to data processing on their first login before accessing the application.
- **Consent management** — Users can view and withdraw their consents at any time from their profile.
- **No third-party cookies** — Every map on screen comes from the instance itself: nothing third-party loads in the browser, so there is no cookie consent to ask.
- **Audit logging** — A trail of GDPR-sensitive operations: login, data export, anonymisation, consent changes, user creation, password operations.
- **Log PII obfuscation** — Email addresses and other personal data are automatically obfuscated in application logs.
- **Data retention** — Automated cleanup, described below.
- **Anonymisation trail** — Each anonymisation is recorded in the audit log, with the action `user.anonymized`.
- **Privacy policy** — A built-in `/privacy` page covering all GDPR requirements.
- **Session invalidation** — Anonymised users are immediately logged out.

For the managed hosting service, MindsersIT acts as data processor under a Data Processing Agreement (DPA) with each congregation. Self-hosted instances are under the sole responsibility of the deploying entity.

## Vulnerability reporting

If you discover a security vulnerability in Unitae, please report it responsibly:

- **Do not** create a public GitHub issue for security problems.
- Use [GitHub Security Advisories](https://github.com/Unitae/unitae/security/advisories) to report vulnerabilities privately.
- See [SECURITY.md](../../SECURITY.md) for the full disclosure policy and reporting details.

### In scope

- Authentication bypass.
- Data leaks between congregations.
- SQL injection, XSS, CSRF.
- Unauthorized file storage access.
- Privilege escalation.

### Response

- 48-hour acknowledgment.
- 7-day initial assessment.
- Credit in release notes (if desired).

### Data retention

The retention cleanup deletes, and clears, only the following:

- **Password-reset links** — once expired (they are valid for 24 hours).
- **Withdrawn consents** — records withdrawn more than two years ago.
- **Document view tracking** — the list of who viewed a board document is emptied once the document has been expired for more than a year.
- **Notification events** — sent or cancelled ones after 7 days, failed ones after 30 days.

The background worker's daily job, at 03:00 UTC, takes care of the rest:

- **People who left** — six months after a person is marked as having left, their record is anonymised: name, contact details, dates and emergency contacts are erased. Their activity reports stay, without a name, so that the congregation's totals remain right. Marking the person as returned before then stops it, and nothing is lost.
- **Their login account** — closed and erased once the record is anonymised. The last administrator's account is kept until there is another administrator.
- **Archives** — export archives are deleted 30 days after they were made, and uploaded import archives once imported or after a day.

The anonymisation can't be undone. It skips a congregation that is suspended or inactive; archives are deleted there too.

Nothing else is removed automatically: the records of people who are still in the congregation, activity and documents remain until someone deletes or anonymises them.

## For technical readers

Implementation details — hashing parameters, cookie attributes, calendar feed token format, audit action keys, file-key templates, log redaction algorithm — are documented in the contributor docs:

- [Architecture — Security](../development/architecture.md#security) — The full reference list.
- [Row-Level Security](../development/row-level-security.md) — How tenant isolation is enforced at the database level.

## Related

- [Roles and Permissions](roles-and-permissions.md) — Permissions, built-in roles, and custom roles you can define yourself.
- [FAQ](../resources/faq.md) — "Is my data safe?" and other common questions.
