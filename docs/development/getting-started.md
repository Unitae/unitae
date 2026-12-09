# Development Setup

Set up a local development environment to contribute to Unitae.

## Prerequisites

- **Node.js** >= 22.22.0
- **pnpm** (package manager)
- **Docker** (for PostgreSQL and Redis)

## Setup

### 1. Clone and Install

```bash
git clone https://github.com/Unitae/unitae.git
cd unitae
pnpm install
```

### 2. Start Infrastructure

Start PostgreSQL and Redis with Docker Compose:

```bash
docker compose -f docker/docker-compose.dev.yml up -d
```

This starts:
- PostgreSQL 17 on port 5432 (user: `unitae`, password: `unitae`, database: `unitae_dev`)
- Redis 7 on port 6379 (no password)

### 3. Configure Environment

Create a `.env` file at the project root:

```ini
DB_URL="postgresql://unitae:unitae@localhost:5432/unitae_dev"
UNITAE_SESSION_SECRET="dev-secret-at-least-32-characters-long"
RESEND_API_KEY="re_123"
REDIS_HOST="localhost"
REDIS_PORT="6379"
```

Optional variables:

```ini
UNITAE_CRON_SECRET="your-cron-secret"          # Required for cron endpoints (/cron/retention, /cron/board-expirations, /cron/process-notifications)
DB_POOL_MAX="10"                  # PostgreSQL connection pool size (default: 10)
GOOGLE_MAPS_API_KEY=""                  # Server only: PDF map page, proximity search
GOOGLE_MAPS_MAP_ID=""                   # Style of the PDF map page
```

> **Running integration tests?** Add `DB_RUNTIME_URL="postgresql://unitae_app:unitae_app@localhost:5432/unitae_dev"` to `.env`. Without it, RLS isolation tests fail with cryptic auth errors because they connect as the superuser instead of the policy-bound `unitae_app` role.

### 4. Initialize the Database

```bash
pnpm prisma generate
pnpm prisma migrate deploy
pnpm prisma db seed
```

### 5. Start the Development Server

```bash
pnpm start:dev
```

Visit `http://localhost:5173`. The setup wizard will guide you through creating the first user — note that this only creates a `UserAccount` (login), not a `Member` (publisher). Add yourself as a publisher from the publishers list once the wizard is done if you want to test publisher-side features.

### 6. Start the Worker (Optional)

In a separate terminal, start the background worker:

```bash
pnpm start:worker
```

The worker processes eight job queues (see [Background Processing](background-processing.md)): territory data sync, email notifications, PDF thumbnail generation, data transfer (export/import), data check (validating an uploaded archive before its import), the daily data-retention sweep, the campaign lifecycle (daily activation and end of publishing campaigns), and recurring events (daily creation of meetings ahead). It's needed if you're working on any of these, such as territory sync, document uploads, board notifications, or congregation export/import.

## Commands

### Run

| Command             | Description                                                                      |
| ------------------- | -------------------------------------------------------------------------------- |
| `pnpm start:dev`    | Development server with HMR                                                      |
| `pnpm start:worker` | Multi-queue background worker (all eight queues)                                |
| `pnpm start:emails` | Email template dev server                                                        |

### Build

| Command             | Description                |
| ------------------- | -------------------------- |
| `pnpm build`        | Production build           |
| `pnpm build:format` | Format and lint with Biome |

### Test

| Command                   | Description                                                              |
| ------------------------- | ------------------------------------------------------------------------ |
| `pnpm test:unit`          | Run unit tests                                                           |
| `pnpm test:unit:watch`    | Run tests in watch mode                                                  |
| `pnpm test:unit:coverage` | Run tests with coverage                                                  |
| `pnpm test:integration`   | Run integration tests (requires running PostgreSQL and `DB_RUNTIME_URL`) |
| `pnpm test:e2e`           | Run E2E tests with Playwright (requires running app)                     |
| `pnpm test:e2e:headed`    | Run E2E tests with browser visible                                       |
| `pnpm test:lint`          | Check formatting, linting and import order (Biome)                       |
| `pnpm test:typecheck`     | Generate types + TypeScript check                                        |

## Before Submitting a PR

Run all checks:

```bash
pnpm build:format     # Format code
pnpm test:typecheck   # Check types
pnpm test:lint        # Check formatting and linting
pnpm test:unit        # Run unit tests
```

## Related

- [Coding Conventions](coding-conventions.md) — Patterns, philosophy, and rules
- [Architecture](architecture.md) — System design, request flow, and data isolation
- [Background Processing](background-processing.md) — BullMQ multi-queue worker architecture
