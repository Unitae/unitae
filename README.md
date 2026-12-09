# Unitae

Open-source web application for managing Jehovah's Witnesses congregations: territories, publisher activity, the information board, the meeting programme and attendance. The interface is available in French, English and European Portuguese.

Built by [MindsersIT](https://mindsers.it/) and available as a managed service at [unitae.app](https://www.unitae.app).

**Website:** [www.unitae.app](https://www.unitae.app) · [Features](https://www.unitae.app/features) · [Self-hosting guide](https://www.unitae.app/self-hosting) · [Documentation](docs/README.md)

## Features

- **Tableau d'affichage (information board)**: share PDF documents with the congregation, with visibility dates, highlighting, read tracking and version history. Live documents are built by the app from the programme, the publisher groups, the pioneers, the organigram, event lists, rotation tables and weekly agendas, on screen and as A4 PDFs.
- **Territoires (territories)**: territories and their entrances, attributions with dates, publishing campaigns, statistics, and PDF territory cards with optional maps. The maps use a base map the instance serves itself.
- **Prospection (building prospection)**: a database of buildings with addresses, which can be synchronised from the French national open address data (BANO).
- **Proclamateurs (publishers)**: profiles, publisher groups with a responsible and a deputy, monthly field service reports, pioneer enrolment and service-year hours, and Excel and PDF exports.
- **Programme et évènements (programme and events)**: event types, weekly repetitions (« Évènements récurrents »), the format of a meeting (on site, hybrid or video), schedules for the programme and for duties, parts held in several rooms, rotations « À tour de rôle », audiences, and absences that flag conflicting assignments.
- **Assistance (attendance)**: two counts per meeting, entered during it and corrected afterwards, with the S-88 card and spreadsheet for the service year.
- **Rights and roles**: fine-grained permissions bundled into built-in and custom roles, an organigram of the congregation's roles and teams, and optional two-factor sign-in with an authenticator app.
- **Notifications and calendar**: debounced e-mail notifications with preferences, and a private calendar feed for each member's assignments and absences.
- **Data transfer**: export and import of a congregation as a `.unitae` archive, run in the background.
- **In-app help**: an « Aide » section with step-by-step articles in French, English and European Portuguese.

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
- **Right to erasure**: admins can anonymise user records while preserving historical reports (Article 17)
- **Consent management**: a consent gate on first sign-in, and a page where users review their consent
- **Privacy policy**: a built-in `/privacy` page, which the instance operator can customise
- **No third-party cookies**: the maps come from the instance itself, so nothing third-party loads in the browser and no cookie consent is needed
- **Audit logging**: a structured audit trail of sensitive operations, such as sign-in, data export, anonymisation, consent and password changes
- **Log PII redaction**: personal data is replaced by a short hash in application logs
- **Data retention**: scheduled sweeps remove expired tokens, old consent records and settled notifications, and members who left more than six months ago are anonymised automatically
- **Tenant isolation**: PostgreSQL Row-Level Security keeps the data of each congregation separate

For the managed hosting service at [unitae.app](https://www.unitae.app), MindsersIT acts as data processor and provides a Data Processing Agreement (DPA) to each congregation.

Self-hosted instances are under the sole responsibility of the deploying entity. MindsersIT has no processor role, since no data transits through its systems.

## Documentation

Full documentation is available in the [`docs/`](docs/README.md) folder:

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
