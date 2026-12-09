# Deployment and demo setup

How the backend is built, deployed to Render and filled with demo data. The frontend is on Vercel and
reaches this backend through the `/api` rewrite in its `vercel.json`.

## Build and start

| Step | Command | Notes |
| --- | --- | --- |
| Install | `pnpm install --frozen-lockfile` | Installs dev dependencies too; the build needs them. |
| Generate client | `pnpm prisma generate` | Run it explicitly on hosts that cache `node_modules` and skip `postinstall`. |
| Build | `pnpm build` | Emits `dist/src/main.js`, because the root config files are compiled too. |
| Start | `pnpm start:prod` | Runs `node dist/src/main.js`. |

CI builds the app, applies the migrations to an empty database, seeds it, starts `pnpm start:prod` and
checks `/health` and an admin login, so a broken start command fails the pull request.

## Environment variables

| Variable | Required | Example | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | yes | `production` | `development`, `test` or `production`. |
| `PORT` | no | `3001` | Render sets it. |
| `DATABASE_URL` | yes | `postgresql://…` | The app refuses to start without it. |
| `JWT_ACCESS_SECRET` | yes | a long random string | Signs access tokens and collaboration tickets. |
| `CORS_ORIGIN` | set it in production | `https://<frontend>.vercel.app` | Comma-separated list. Defaults to `http://localhost:3000`. |
| `SWAGGER_ENABLED` | no | `true` | Serves `/docs`. Defaults to `false` when `NODE_ENV=production`. |
| `APP_URL` | set it in production | `https://<frontend>.vercel.app` | Frontend origin used in email links. Defaults to the first `CORS_ORIGIN`. |
| `MAIL_TRANSPORT` | no | `maileroo` | `log` (default) writes emails to the server log instead of sending them; `maileroo` or `brevo` sends them. |
| `MAILEROO_API_KEY` | with `maileroo` | a sending key | Maileroo → Domains → your domain → Sending Keys. |
| `BREVO_API_KEY` | with `brevo` | `xkeysib-…` | Brevo → SMTP & API → API keys. |
| `MAIL_FROM_EMAIL` | with `maileroo` or `brevo` | `no-reply@mail.example.com` | Maileroo: any address on the domain verified in Maileroo. Brevo: a sender verified in Brevo (Senders, domains & dedicated IPs → Senders). |
| `MAIL_FROM_NAME` | no | `Nodus` | Sender display name. Defaults to `Nodus`. |
| `NODE_VERSION` | Render only | `24` | Matches `.nvmrc`. |
| `SHADOW_DATABASE_URL` | no | `postgresql://…/shadow` | Only for `pnpm db:check-migrations`. Never point it at real data. |

### Email (password recovery)

`POST /api/auth/password/forgot` emails a single-use link to `APP_URL/reset-password?token=…` that
expires after 30 minutes. With the default `MAIL_TRANSPORT=log`, nothing is sent: outside production the
whole email, link included, is printed to the server log, which is enough for local development and
tests. In production the log only records that an email was not delivered, so password recovery needs
`MAIL_TRANSPORT=maileroo` (or `brevo`) there. Both are used over their HTTPS APIs because Render's free web
services block outbound SMTP ports.

**Maileroo (production choice).** Sends from your own domain, so mail is far less likely to land in spam.
Setup:

1. Sign up at maileroo.com, then Domains → Add domain. Use a subdomain such as `mail.example.com`, so the
   records don't touch the root domain's own mail.
2. Add the DNS records Maileroo shows at your DNS provider: the SPF TXT record
   (`v=spf1 include:_spf.maileroo.com -all`) and the DKIM TXT record `maileroo._domainkey`, plus any others it
   lists (DMARC is optional but helps). Wait until Maileroo marks the domain verified.
3. In that domain's Sending Keys, create a key and leave any IP restriction off (Render's outbound IPs
   change; a restricted key gets HTTP 403).
4. On Render set `MAIL_TRANSPORT=maileroo`, `MAILEROO_API_KEY=<sending key>`,
   `MAIL_FROM_EMAIL=no-reply@mail.example.com`, optionally `MAIL_FROM_NAME`, and `APP_URL` to the frontend
   origin. Render redeploys on save.

Click tracking is turned off for these emails so the reset link is not rewritten. If sending fails, the
backend logs `Maileroo rejected the email (<status>): <message>`; the forgot-password endpoint still answers
202 either way, so check the Render logs.

**Brevo (alternative).** Its free plan sends 300 emails a day, and a single verified sender address is
enough; no domain is needed. Set `MAIL_TRANSPORT=brevo`, `BREVO_API_KEY` and `MAIL_FROM_EMAIL`.

Keep real values in Render's environment settings and in your own `.env`, never in the repository.

## Render

Current service settings:

- **Build:** `NODE_ENV=development corepack pnpm install --frozen-lockfile && corepack pnpm prisma generate && corepack pnpm prisma db push && corepack pnpm build`
- **Start:** `node dist/src/main.js` (same as `pnpm start:prod`)
- **Health check path:** `/health`

`NODE_ENV=development` on install keeps the dev dependencies that the build needs. The app itself runs
with `NODE_ENV=production`.

### Moving production from `db push` to migrations

The schema has been tracked as migrations since `20261106025336_init`, and CI fails when the schema and
the migrations differ. Production still applies the schema with `prisma db push`, which applies changes
without recording them and can drop columns without asking. Switch it once, from a shell whose
`DATABASE_URL` is the production database:

1. Check that production matches the committed migrations. This only reads the database:

   ```bash
   pnpm exec prisma migrate diff --from-config-datasource --to-migrations prisma/migrations --exit-code
   ```

   It should print `No difference detected.` If it lists changes, stop and sort them out first.
2. Mark the baseline as already applied, so Prisma does not try to recreate existing tables:

   ```bash
   pnpm exec prisma migrate resolve --applied 20261106025336_init
   ```

   Do the same for any later migration that step 1 showed is already in the database.
3. In the Render build command, replace `corepack pnpm prisma db push` with `corepack pnpm db:deploy`.
4. Redeploy and check the smoke list below.

From then on, every schema change ships as a migration and Render applies it on deploy.

## Demo data

`pnpm db:seed:dev` adds fixed demo rows. Rows have fixed ids, so running it again leaves existing data
alone. The one exception is the seed's own course blocks: a rerun puts them back in seed order and adds
content keys they are missing, so a database seeded by an older version gets the new demo content. It refuses to run when `NODE_ENV=production`, so set `NODE_ENV=development` for that one command
when seeding the hosted database on purpose.

Every account uses the password `password123`:

| Role | Email | What it has |
| --- | --- | --- |
| Student | `student@dath261.dev` | Enrolled in Algorithms; owns the "Algorithms study group" workspace |
| Student | `classmate@dath261.dev` | Member of the study group, for collaboration demos |
| Lecturer | `lecturer@dath261.dev` | Owns Algorithms, Databases (published) and Compilers (draft) |
| Admin | `admin@dath261.dev` | Admin screens only; admins have no workspace |

Algorithms has a Markdown text lesson, a slides PDF, a 2:30 lecture video (a workspace page references it
at 1:35, the "BFS step by step" part) and "Quiz 1": three auto-graded questions (single choice,
true/false, multiple choice), three attempts, best score counts. The answers are a queue, false, and
Prim's + Kruskal's. Databases has a text lesson and a normal-forms handout PDF, so it can be used for a
fresh enrollment.

The video and PDFs are real files the team made for the demo. They live in the frontend repository under
`public/demo/` and are served by Vercel at `https://dath261-lms-frontend.vercel.app/demo/…`. Set
`SEED_MEDIA_BASE_URL` (for example `http://localhost:3000/demo`) to point the seed at another copy. A
rerun of the seed swaps in these files only on seed blocks that still point at the old `example.com`
placeholders; a block whose URL a lecturer already changed keeps it.

## Resetting a local database

`pnpm db:reset:dev` drops every table in the `DATABASE_URL` database, reapplies the migrations and
reseeds it. Because a `.env` can point at the hosted database, it only runs when the database host is
`localhost`, `127.0.0.1` or `::1`. To reset another throwaway database, set `ALLOW_DB_RESET=true` for
that one command. Never use it on production.

## Smoke checklist after a deploy

1. `GET https://<backend>/health` returns `{"status":"ok"}`.
2. `https://<backend>/docs` loads when `SWAGGER_ENABLED=true`.
3. On the frontend, sign in as each demo account; the admin lands on `/admin`.
4. As the student, open a page in the study group workspace, and open the same page as the classmate in
   another browser. Edits show up on both sides within a few seconds, which shows `VITE_COLLAB_URL`
   (`wss://<backend>/api/collab`) is right.
5. Sign out and back in; the session refresh works (the refresh cookie lives on `/api/auth`).
6. On the login page, use "Forgot password?" with an account whose inbox you can read. The email arrives
   and its link sets a new password (needs `MAIL_TRANSPORT=maileroo` or `brevo`).
