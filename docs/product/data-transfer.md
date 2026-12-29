# Data Transfer (Export & Import)

Unitae lets the people holding the right permissions export and import entire congregation data as `.unitae` archive files. This is useful for migrating between instances, creating backups, or restoring data.

## Export

### How to export

1. Open **Settings → Import and export** (in the Data group), then the **Export** tab
2. Choose export options:
   - **Include the information board’s documents (PDF)** — Includes the uploaded board documents. The files can make the archive much larger.
   - **Include the audit log** — Include the full audit trail history.
3. Click **Start the export**
4. The export runs in the background. A progress page shows the current status.
5. When complete, download the `.unitae` archive file.

### What is exported

The archive contains all congregation data:

- Members (publisher profiles) and login accounts (without passwords — recipients must reset their password after import)
- Roles, role memberships, and the permissions that each role grants
- Territories, buildings, and building entrances with prospection data
- The congregation's territory types, with everything set on them, and the zone of each territory that has one
- Territory map overlays and the congregation perimeter
- Publishing campaigns, the territories each one covers, and territory assignments, paused ones included
- Publisher groups, activity records, and pioneer enrolments
- Publisher emergency information — the DPA-card and survival-backpack flags travel with each member; emergency contacts are exported alongside them
- Events, with their schedules and their assignments, and their answers to the custom fields
- Event types, their repetitions, schedule templates with their parts and duties, and the role gating that decides who can be assigned
- Audiences of events and repetitions
- The visiting-speaker registry
- Board sections (with role-based visibility) and documents (with optional uploaded files)
- Settings and notification preferences
- Consent records
- Audit logs (optional)

### Archive format

The export produces a single `.unitae` file that bundles your congregation's data — and the uploaded documents too, when “Include the information board’s documents (PDF)” is ticked. Treat it as a self-contained backup: keep it somewhere safe, and import it back whenever you need to restore.

## Import

### How to import

1. Open **Settings → Import and export** (in the Data group), then the **Import** tab
2. Upload a `.unitae` archive file (max 500 MB)
3. The system validates the archive and detects conflicts:
   - **User email conflicts** — Users with matching email addresses
   - **Territory number conflicts** — Territories with matching numbers
   - **Event type conflicts** — Event types with matching keys
4. Review the conflict summary, entity counts, and warnings
5. Click **Start the import**
6. The import runs in the background. A progress page shows the current status.

### Conflict resolution

- **Login accounts**: Skipped if the email already exists in a different congregation. Updated if in the same congregation.
- **Member profiles**: Always inserted with fresh identifiers; the relationships to attributions, activity reports, and assignments are rewired automatically.
- **Territories**: Updated with the imported data if the number matches, the type included. Before the import starts, a warning names the territories that will change type: they keep their assignments, and their list of entrances is replaced by the one in the archive.
- **Territory zones**: The archive's zones replace the ones here. A territory that has no zone in the archive keeps its own, unless the archive changes its type or gives that ground to another territory. A zone that would overlap that of a territory missing from the archive is left out. Before the import starts, a warning names the territories whose zone will be left out or deleted. Territories of a type made by zone then hold the entrances inside their zone, whatever list the archive had.
- **Territory types**: The archive's own types are added. One that is already here, or has the same name, is updated: its name, its entrance in the building survey, its assignment duration, and whether it is made by entrance or by zone. It keeps its letter, and also its name when another type here already has the archive's. A new type whose letter is taken gets two letters. An archive made before zones existed does not change how types are made.
- **Campaigns**: One the congregation already has (same name and dates) stays as it is, and the imported territory assignments join it. Only one campaign may run at a time: a running one that cannot go on beside another is restored as ended, and its end options apply to its assignments. Left out are one that never started, when it could not run beside another or its dates are past, and one whose chosen territories did not come back. The import does not list any of this.
- **Event types**: Updated in place when the key matches; their repetitions come with the archive's repetitions.

### Important notes

- **Passwords are never imported.** All imported users must reset their password via email.
- **Internal identifiers are reissued.** When data is imported into a fresh congregation, every record gets a new internal identity and Unitae automatically re-stitches the relationships between them.
- **A territory may be refused while an import runs.** The territory editor, _New territory_, _Create in bulk_, the building survey and _Settings › Territory types_ then say that another operation is under way after a few seconds: nothing is saved, and the work stays on the page to be saved again a few minutes later.
- The import is recorded in the audit trail.

## Permissions

An export needs the permission _Can export a full congregation archive_. An import needs _Can import a congregation archive_ and _Can do anything in the congregation_, since it restores roles, rights and accounts. The Data part of Settings opens to anyone with the export permission, or with both import permissions.

## Related

- [Security](security.md) — Data isolation and GDPR tools
- [Feature Overview](feature-overview.md) — See all features at a glance
