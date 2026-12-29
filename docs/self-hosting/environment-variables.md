# Environment Variables

Complete reference for all configuration variables used by Unitae.

## Required

| Variable                | Description                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB_URL`                | PostgreSQL connection string (e.g., `postgresql://user:pass@host:5432/dbname`)                                                                                                                                                                                                                                |
| `UNITAE_SESSION_SECRET` | Cookie signing secret. Must be at least 32 characters — the app **refuses to boot in production** on a shorter value or the example placeholder. Also derives the encryption key for enrolled 2FA seeds and the instance's push key. Supports rotation: comma-separate `new-secret,old-secret` (first entry is current). Keep this secret |

### Rotating the session secret

To change the secret without logging everyone out or forcing 2FA re-enrollment, put the **new** secret first and keep the **old** one after it, comma-separated:

```ini
UNITAE_SESSION_SECRET="new-secret,old-secret"
```

The first entry signs new cookies; every entry still validates existing cookies and decrypts enrolled 2FA seeds. Every entry must meet the 32-character minimum, and the value must not be only separators/whitespace (the app refuses to boot on an empty secret list).

**Keep the old secret until every 2FA user has re-enrolled.** Unlike session cookies (which expire within 1h/8h), enrolled TOTP seeds are stored encrypted with the secret that was current at enrollment and are **never re-encrypted**. Dropping the old secret from the list therefore locks out every user who enrolled before the rotation — they would have to re-enroll. Remove the trailing entry only once you are certain no seed still depends on it (or you accept forcing re-enrollment for the remainder).

> **Upgrade note:** each entry is trimmed of surrounding whitespace. If your existing secret carries leading/trailing whitespace (a common footgun with file- or `echo`-derived secrets), the effective key changes on upgrade — logging everyone out and forcing 2FA re-enrollment. If so, add the whitespace-preserved value as a trailing rotation entry when upgrading.

## Application

| Variable                    | Default                            | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNITAE_BASE_URL`           | `http://localhost:<port>`          | The address people reach the instance at (e.g., `https://unitae.example.com`). Links in emails and shared messages, the domain congregation subdomains hang from, and the default email sender all derive from it. Without it they point to the server itself (`http://localhost:8080` with the official images) and a warning is logged at start — set it on any instance people reach from another machine. It is never guessed from incoming requests: a forged `Host` header would send password-reset links elsewhere |
| `UNITAE_COOKIE_DOMAIN`      | —                                  | Session cookie domain. Set in production to match your domain                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `UNITAE_MULTI_TENANT`       | `false`                            | Enable multi-congregation mode. Set to `true` to allow multiple congregations                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `UNITAE_LOG_LEVEL`          | `info`                             | Winston log level (`error`, `warn`, `info`, `debug`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `UNITAE_WEB_PORT`           | —                                  | HTTP server port. Read by `pnpm start`; falls back to `PORT`, then to `3000` (`5173` in development) if neither is set. The official Docker images set this to `8080`, which is what the rest of this doc assumes                                                                                                                                                                                                                                                                                                                                  |
| `UNITAE_TRUST_PROXY`        | `loopback, linklocal, uniquelocal` | Which reverse proxies the app trusts for `X-Forwarded-Proto` / `X-Forwarded-Host` / `X-Forwarded-For` (the client address the rate limits count), in Express [`trust proxy`](https://expressjs.com/en/guide/behind-proxies.html) syntax: `true`, a hop count, or a comma-separated list of addresses, subnets and preset names. The default trusts a proxy on the same machine, Docker network or LAN. Set it only if your proxy reaches the app from another address, e.g. `100.64.0.0/10` for Tailscale. See [Reverse Proxy](getting-started.md#reverse-proxy-tls)                      |
| `UNITAE_CRON_SECRET`        | —                                  | Bearer token for authenticating cron endpoint requests (`/cron/*`). When unset, all cron endpoints reject with 401                                                                                                                                                                                                                                                                                                                                                                                                         |
| `UNITAE_WORKER_HEALTH_PORT` | `9090`                             | HTTP port for the background worker's health check endpoint                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

## Database

| Variable         | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB_URL`         | —       | PostgreSQL connection string (required). Used for migrations and seed                                                                                                                                                                                                                                                                                                                                                                                 |
| `DB_RUNTIME_URL` | —       | **Non-superuser** connection string for the runtime — enables RLS enforcement. **Required in production**: the app refuses to boot when this is unset or points at a superuser / `BYPASSRLS` role (it would run with no database-level tenant isolation). Falls back to `DB_URL` only in development, with a warning. The Docker Compose stack defaults this to the `unitae_app` role. See [Row-Level Security](../development/row-level-security.md) |
| `DB_POOL_MAX`    | `10`    | Maximum number of PostgreSQL connections in the pool                                                                                                                                                                                                                                                                                                                                                                                                  |

The database connection is configured in `prisma.config.ts`, not in `schema.prisma`.

## Redis

| Variable         | Default     | Description                                              |
| ---------------- | ----------- | -------------------------------------------------------- |
| `REDIS_HOST`     | `localhost` | Redis hostname. Set to `redis` when using Docker Compose |
| `REDIS_PORT`     | `6379`      | Redis port                                               |
| `REDIS_PASSWORD` | —           | Redis password. Required in production                   |

Redis is used for the BullMQ job queue and authentication rate limiting.

## Rate Limiting

Authentication rate limiting is backed by Redis (via a fail-fast `redisRateLimit` client). Login is keyed on the client IP plus an instance-wide global counter — **never** on the target email — so no one can lock out a specific account. Windows are 15 minutes, except registrations, confirmation links and the second password-reset limit per address, which are counted over 24 hours. When Redis cannot be reached, sign-in, two-step verification, password changes, password resets, registrations and new confirmation links are refused, and the page says the service is temporarily unavailable rather than that there were too many attempts.

| Variable                         | Default | Description                                                                                                                                                          |
| -------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LOGIN_RATE_LIMIT_IP_MAX`        | `10`    | Max failed login attempts per client IP per 15-minute window                                                                                                         |
| `LOGIN_RATE_LIMIT_GLOBAL_MAX`    | `100`   | Max failed login attempts instance-wide per 15-minute window                                                                                                         |
| `TWO_FACTOR_RATE_LIMIT_MAX`      | `5`     | Max failed two-factor attempts per account per 15-minute window: at sign-in, and the proof of the current code before enrolling again or turning the second step off |
| `PASSWORD_CHANGE_RATE_LIMIT_MAX` | `5`     | Max failed current-password checks per account per 15-minute window when changing the password                                                                       |
| `REGISTER_RATE_LIMIT_IP_MAX`     | `10`    | Max registration attempts on `/register` per client IP (per /64 network in IPv6) per 24 hours, those refused because the address is taken included                   |

## Email

| Variable            | Default                                                    | Description                                                                                                                                  |
| ------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `RESEND_API_KEY`    | —                                                          | [Resend](https://resend.com/) API key for sending emails. Without this, the app works but cannot send password reset emails or notifications, and in multi-congregation mode new admins are not asked to confirm their address |
| `UNITAE_EMAIL_FROM` | `Unitae <noreply@` + the domain of `UNITAE_BASE_URL` + `>` | Default sender address for outgoing emails. Must match a verified domain in your Resend account                                              |

## Push Notifications

Nothing to set: the instance makes its own Web Push keys the first time someone opens the bell's panel or the notifications page, and keeps them in the database (the private key encrypted with `UNITAE_SESSION_SECRET`). Rotate that secret as described above, keeping the previous one listed: if the previous one is dropped, the stored key no longer decrypts and push stops (the logs say so); delete the `PushKey` row to make new keys, and every browser subscribes again on its next visit to the notifications page. The worker posts each push to the browser's push service (Google, Apple, Mozilla or Microsoft) over HTTPS, so it needs outbound access on port 443.

| Variable                  | Default                                                      | Description                                                                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNITAE_PUSH_PUBLIC_KEY`  | —                                                            | Your own Web Push (VAPID) public key, with `UNITAE_PUSH_PRIVATE_KEY`; both or neither. Changing the keys makes every device subscribe again: forgotten at its next push, each browser subscribes afresh on its next visit to the notifications page  |
| `UNITAE_PUSH_PRIVATE_KEY` | —                                                            | The private half                                                                                                                                                                                  |
| `UNITAE_PUSH_SUBJECT`     | The congregation's `https://` address, else the project's page | Who push services may contact about your pushes: an `https:` URL or a `mailto:` address. Apple refuses `localhost`                                                                                |

## File Storage

By default, uploaded files are stored on the local filesystem. Set `S3_ENDPOINT` to switch to S3-compatible storage.

### Local Filesystem (Default)

| Variable              | Default           | Description                  |
| --------------------- | ----------------- | ---------------------------- |
| `UNITAE_STORAGE_PATH` | `content/uploads` | Directory for uploaded files |

### S3-Compatible Storage

| Variable        | Default  | Description                                                     |
| --------------- | -------- | --------------------------------------------------------------- |
| `S3_ENDPOINT`   | —        | S3-compatible endpoint URL. When set, enables S3 storage driver |
| `S3_REGION`     | `auto`   | S3 region                                                       |
| `S3_BUCKET`     | `unitae` | S3 bucket name                                                  |
| `S3_ACCESS_KEY` | —        | S3 access key                                                   |
| `S3_SECRET_KEY` | —        | S3 secret key                                                   |

## Maps

| Variable              | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNITAE_MAP_TILES`    | —       | The base map of every map on screen (_My territories_, a territory's page, the territory editor, _Create in bulk_, the _Congregation map_ drawing) and of the printed cards of territories made by zone: a Protomaps PMTiles file, as a path on the server, `s3://bucket/key` (a private bucket, read with the `S3_*` credentials above) or a public `https://` URL. The app serves its tiles itself. Without it those maps are hidden: the editor finds entrances by address and _Congregation map_ works through GeoJSON import and export. See [Maps](maps.md) |
| `GOOGLE_MAPS_API_KEY` | —       | Google Maps API key, used by the server only. Enables the map page of the PDF cards of territories made by entrance and **proximity ranking in the territory/attribution search** (typing an address ranks the matching territories by distance)                                                                                                                                                                                                                                                                                                      |
| `GOOGLE_MAPS_MAP_ID`  | —       | Google Maps Map ID styling the PDF map page. Requires `GOOGLE_MAPS_API_KEY`                                                                                                                                                                                                                                                                                                                                                                                                                                         |

The API key needs the **Maps Static API** and the **Geocoding API** enabled in the Google Cloud Console. The Geocoding API powers the proximity search; geocoded addresses are cached in Redis for 90 days so repeat searches don't re-query the API.

When `GOOGLE_MAPS_API_KEY` is not set, the PDF map page is skipped and the proximity ranking in the territory search degrades silently to text-only matches.

## Open Data Sync

| Variable                     | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNITAE_OPEN_DATA_ALLOWLIST` | —       | Comma-separated extra hostnames allowed as BANO / open-address CSV sources, in addition to the built-in defaults (`bano.openstreetmap.fr`, `adresse.data.gouv.fr`, `data.gouv.fr`). This is an SSRF control: the territory open-data sync rejects any URL whose host is not allowlisted, and also rejects non-HTTPS URLs and non-standard ports. Set this only if you point the sync at a private mirror. See [Open Data Sync](open-data-sync.md) |

## Security

The application sets security response headers (CSP, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, …) on every response — no reverse proxy required. `Strict-Transport-Security` (HSTS) is emitted only over HTTPS (detected via the `X-Forwarded-Proto` header a TLS-terminating proxy sets, or an `https://` request URL).

The Content-Security-Policy is enforced: browsers block what it does not allow, and POST what they blocked to `/csp-report`. Each report becomes one `warn` log line with `"service":"csp-report"` and `"message":"CSP violation"` (directive, blocked URI, page, source file; query strings removed). A line means a browser blocked something: usually code injected into the page (a reverse proxy that adds analytics or optimises scripts does that), sometimes a feature of Unitae whose source is missing from the policy; please report that one. Reports caused by browser extensions are ignored.

| Variable             | Default            | Description                                                                                                                                                                                                                                                                                                                                                         |
| -------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNITAE_HSTS_HEADER` | `max-age=63072000` | Full `Strict-Transport-Security` header value. The default omits `includeSubDomains`/`preload` because the app can't know your subdomain topology and those directives are near-irreversible for the `max-age` window. Set the complete value (e.g. `max-age=63072000; includeSubDomains; preload`) when you control **every** subdomain of your registrable domain |

## Instance settings

`HOST_SETTINGS` holds, as one JSON object, what makes an instance its own: where it sends people outside the app, and who runs it. Everything is optional; an instance that sets nothing links to nowhere else and describes itself, on its privacy page, as run by whoever deployed it.

```ini
HOST_SETTINGS='{"branding":{"platformName":"Example Congregations","homeUrl":"https://example.org"},"operator":{"name":"Example Congregations","privacyContact":"privacy@example.org","privacyPolicyUrl":"https://example.org/privacy"}}'
```

| Key                                       | Description                                                                                                                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branding.homeUrl`                        | Your own site. A visitor who reaches an address with no congregation behind it (multi-tenant) is offered to go there. Without it, no button is shown                                |
| `branding.platformName`                   | The name in the button, which reads "Go to {name}". Defaults to the host of `homeUrl`                                                                                   |
| `operator.name`                           | Who runs the instance. The privacy page says the instance is run by them                                                                                                            |
| `operator.privacyContact`                 | The email address data-protection requests go to, shown on the privacy page                                                                                                         |
| `operator.privacyPolicyUrl`               | Your own privacy policy. The privacy page announces it at the top and links to it: it complements Unitae's policy, which describes what the software does, rather than replacing it |

A value that is not what its key expects — a link that is not an `http(s)` address, a contact that is not an email address — is ignored and reported once in the logs at start; the rest of the settings still apply.

## Docker Compose

These variables are used by `compose.yaml` for the PostgreSQL and Redis containers:

| Variable               | Default                                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB_USER`              | `unitae`                               | PostgreSQL superuser (aliased to `POSTGRES_USER` in the container)                                                                                                                                                                                                                                                                                                                                                                                                   |
| `DB_PASSWORD`          | —                                      | PostgreSQL password (required, aliased to `POSTGRES_PASSWORD`)                                                                                                                                                                                                                                                                                                                                                                                                       |
| `DB_NAME`              | `unitae`                               | PostgreSQL database name (aliased to `POSTGRES_DB`)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `DB_RUNTIME_PASSWORD`  | Value of `DB_PASSWORD`                 | Password for the `unitae_app` non-superuser role the app and worker connect as (RLS enforcement). **Set a different value from `DB_PASSWORD`**, so the web and worker containers never hold the superuser password. It is applied when the database is first created; on an existing database, change it with `ALTER ROLE unitae_app PASSWORD '…'` first (see [Getting Started](getting-started.md)). See [Row-Level Security](../development/row-level-security.md) |
| `REDIS_PASSWORD`       | —                                      | Redis password (required)                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `UNITAE_WEB_IMAGE`     | `ghcr.io/unitae/unitae:latest`         | Docker image for the web service                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `UNITAE_WORKER_IMAGE`  | `ghcr.io/unitae/unitae/worker:latest`  | Docker image for the background worker service                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `UNITAE_MIGRATE_IMAGE` | `ghcr.io/unitae/unitae/migrate:latest` | Docker image for the database migration service. Runs `prisma migrate deploy` and exits                                                                                                                                                                                                                                                                                                                                                                              |

## Development Defaults

The development Docker Compose (`docker/docker-compose.dev.yml`) uses these defaults:

```ini
DB_URL="postgresql://unitae:unitae@localhost:5432/unitae_dev"
REDIS_HOST="localhost"
REDIS_PORT="6379"
# No REDIS_PASSWORD in development
```

## Related

- [Getting Started](getting-started.md) — Deploy with Docker Compose or PM2
- [Cron Jobs](cron-jobs.md) — Set up recurring maintenance tasks
- [Row-Level Security](../development/row-level-security.md) — `DB_RUNTIME_URL` and tenant isolation
