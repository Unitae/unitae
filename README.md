<p align="center">
  <img src="public/icon.svg" width="88" alt="" />
</p>

<h1 align="center">Unitae</h1>

<p align="center">
  An open-source web application for managing Jehovah's Witnesses congregations:<br />
  territories, publisher activity, the information board, the meeting program and attendance.
</p>

<p align="center">
  <a href="https://github.com/Unitae/unitae/actions/workflows/continuous-integration.yml"><img src="https://github.com/Unitae/unitae/actions/workflows/continuous-integration.yml/badge.svg" alt="Continuous integration status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-1a1d23" alt="License: AGPL-3.0" /></a>
  <img src="https://img.shields.io/badge/languages-French%20%C2%B7%20English%20%C2%B7%20European%20Portuguese-1a1d23" alt="Languages: French, English, European Portuguese" />
</p>

<p align="center">
  <a href="https://www.unitae.app">unitae.app</a> ·
  <a href="https://www.unitae.app/features">Features</a> ·
  <a href="https://www.unitae.app/self-hosting">Self-hosting guide</a> ·
  <a href="docs/README.md">Documentation</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/dashboard-dark.webp" />
    <img src="docs/assets/readme/dashboard-light.webp" width="900" alt="The dashboard: attendance for the midweek meeting, field service groups with their reports, and what needs attention" />
  </picture>
</p>

Built by [MindsersIT](https://mindsers.it/) and available as a managed service at [unitae.app](https://www.unitae.app). The interface is available in French, English and European Portuguese.

## Features

- **Information board**: share PDF documents with the congregation, with visibility dates, highlighting, read tracking and version history. Live documents are built by the app from the program, the field service groups, the pioneers, the organization chart, event lists, rotation tables and weekly agendas, on screen and as A4 PDFs.
- **Territories**: territories and their entrances, territory assignments with dates, campaigns, statistics, and PDF territory cards with optional maps. The maps use a base map the instance serves itself.
- **Building survey**: a database of buildings with their addresses, which can be synchronized from the French national open address data (BANO).
- **Publishers**: profiles, field service groups with a group overseer and an assistant, monthly field service reports, pioneer enrollment and service-year hours, and Excel and PDF exports.
- **Meetings and programs**: event types, recurring events, the format of a meeting (on site, hybrid or video), schedules for the program and for duties, parts held in several rooms, duties that rotate week by week, audiences, and absences that flag conflicting assignments.
- **Attendance**: two counts per meeting, entered during it and corrected afterwards, with the S-88 card and spreadsheet for the service year.
- **Roles and permissions**: fine-grained permissions bundled into built-in and custom roles, an organization chart of the congregation's roles and teams, and optional two-step verification with an authenticator app.
- **Notifications and calendar**: e-mail notifications, sent in batches and configurable per member, and a private calendar feed for each member's assignments and absences.
- **Data transfer**: export and import of a congregation as a `.unitae` archive, run in the background.
- **In-app help**: a Help section with step-by-step articles in French, English and European Portuguese.

## Screens

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/events-dark.webp" />
    <img src="docs/assets/readme/events-light.webp" width="900" alt="The events list for the week, with the schedules of each meeting and their state" />
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/territories-dark.webp" />
    <img src="docs/assets/readme/territories-light.webp" width="900" alt="The territories list, with the state of each territory and who holds it" />
  </picture>
</p>

The screens show the demo congregation, with invented data.

## Getting Started

There are three ways to use Unitae:

|                                                                | Best for                                                 |
| -------------------------------------------------------------- | -------------------------------------------------------- |
| [**Managed hosting**](docs/managed-hosting/getting-started.md) | Sign up and start using immediately, zero setup          |
| [**Self-hosted**](docs/self-hosting/getting-started.md)        | Run Unitae on your own server with Docker Compose or PM2 |
| [**Development**](docs/development/getting-started.md)         | Set up a local environment to contribute                 |

### Quick start for developers

Requirements: Node.js 22.22 or later, pnpm, and Docker (for PostgreSQL 17 and Redis 7).

```bash
pnpm install
docker compose -f docker/docker-compose.dev.yml up -d
pnpm prisma generate
pnpm prisma migrate deploy
pnpm prisma db seed
pnpm start:dev          # http://localhost:5173
pnpm start:worker       # optional: background jobs, in a second terminal
```

The full setup, including the `.env` file, is in [docs/development/getting-started.md](docs/development/getting-started.md). Before a pull request, run `pnpm test:unit && pnpm test:lint && pnpm test:typecheck`.

### Stack

- **Application**: React Router 8 and React 19 in TypeScript, served by Express
- **Data**: PostgreSQL 17 with Row-Level Security for tenant isolation, through Prisma 7
- **Background jobs**: Redis 7 and BullMQ, in a separate worker process
- **Interface**: Tailwind CSS 4
- **Quality**: Biome, Vitest, Playwright

## Self-hosting

Unitae runs on your own server with the Docker Compose file at the root of this repository, or with PM2 on Node.js. Both are described in [docs/self-hosting/getting-started.md](docs/self-hosting/getting-started.md).

The app needs a few settings, such as the public address of the instance and a session secret of at least 32 characters. It refuses to start in production with a short secret. The full reference is [docs/self-hosting/environment-variables.md](docs/self-hosting/environment-variables.md).

Self-hosted instances get the same features as the managed service at [unitae.app](https://www.unitae.app), with no plan limits.

## GDPR Compliance

Unitae processes religious affiliation data (special category data under GDPR Article 9). The application includes built-in tools to help congregations comply with European data protection regulations:

- **Data export**: users and admins can download all personal data as JSON (Articles 15 & 20)
- **Right to erasure**: admins can anonymize user records while preserving historical reports (Article 17)
- **Consent management**: a consent gate on first sign-in, and a page where users review their consent
- **Privacy policy**: a built-in `/privacy` page, which the instance operator can customize
- **No third-party cookies**: the maps and the fonts come from the instance itself, so nothing third-party loads in the browser and no cookie consent is needed
- **Audit logging**: a structured audit trail of sensitive operations, such as sign-in, data export, anonymization, consent and password changes
- **Log PII redaction**: personal data is replaced by a short hash in application logs
- **Data retention**: scheduled sweeps remove expired tokens, old consent records and settled notifications, and members who left more than six months ago are anonymized automatically
- **Tenant isolation**: PostgreSQL Row-Level Security keeps the data of each congregation separate

For the managed hosting service at [unitae.app](https://www.unitae.app), MindsersIT acts as data processor and provides a Data Processing Agreement (DPA) to each congregation.

Self-hosted instances are under the sole responsibility of the deploying entity. MindsersIT has no processor role, since no data transits through its systems.

## Documentation

Full documentation is in the [`docs/`](docs/README.md) folder:

- [What is Unitae?](docs/product/what-is-unitae.md): product overview and background
- [Feature Overview](docs/product/feature-overview.md): what you can do with Unitae
- [Self-Hosting vs Managed Hosting](docs/managed-hosting/self-hosting-vs-managed.md): compare your options
- [Environment Variables](docs/self-hosting/environment-variables.md): full configuration reference
- [Development](docs/development/getting-started.md): setup, conventions and architecture for contributors
- [FAQ](docs/resources/faq.md): common questions answered

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for how to get started, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for the community rules. To report a security issue, see [SECURITY.md](SECURITY.md).

Translations are welcome too: the translation guide is in [CONTRIBUTING.md](CONTRIBUTING.md#translating-unitae).

## License

[AGPL-3.0](LICENSE). All application code is open source. See [Licensing](docs/resources/licensing.md) for what this means for you.
