# Nodus — Backend

[![CI](https://github.com/TheBluemist1404/dath261-lms-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/TheBluemist1404/dath261-lms-backend/actions/workflows/ci.yml)

NestJS backend for **Nodus**, the learner-oriented learning management system built for DATH 261.

The system combines conventional LMS workflows with a student-owned knowledge workspace, permission-aware references to canonical course material, assessment/progress workflows, and real-time collaborative study spaces.

## Source of Truth

Detailed requirements and system modelling live in Notion:

- [Proposal](https://app.notion.com/p/3d9eb649baec804ab901f1ac0a960daa)
- [Requirements & System Modelling](https://app.notion.com/p/3dceb649baec80239320fab55e7a7208)

Notion is canonical for product behavior, domain boundaries, authorization rules, and data modelling. This repository implements those decisions rather than redefining them independently.

## Live deployment

| What | URL |
| --- | --- |
| Web app (Vercel) | https://dath261-lms-frontend.vercel.app |
| API (Render) | https://dath261-lms-backend.onrender.com/api |
| Health | https://dath261-lms-backend.onrender.com/health |

The free Render instance sleeps when idle, so the first request after a pause can take about 30 seconds.
Demo accounts (all with password `password123`) are listed in [Demo data](#demo-data).

## Features

Every route below is under `/api` and documented in Swagger at `/docs`.

| Area | Module | What it does |
| --- | --- | --- |
| Accounts | `auth`, `users`, `authorization` | Register, login, rotating refresh-token sessions (httpOnly cookie on `/api/auth`), logout, `GET /auth/me`; role guards for Student, Lecturer and Admin |
| Courses | `courses`, `course-blocks` | Lecturer course CRUD, publish/unpublish, ordered content blocks (MODULE, TEXT, VIDEO, FILE, QUIZ) with modules holding child blocks; public catalog, search and guest outline |
| Enrollment | `enrollments` | Enroll, leave, "my courses", lecturer roster, mark an enrollment completed |
| Learning | `progress` | Block completion, resume position, per-course progress for students and lecturers |
| Quizzes | `quiz` | Quiz authoring (top level or inside a module), availability window, deadline with late flag, attempt limits and scoring modes, automatic grading, attempt history, releasing results |
| Notifications | `notification` | New content, assessment due and results released notifications, unread count, upcoming deadlines |
| Workspaces | `workspaces`, `pages`, `search` | Student-owned workspaces, nested pages, archive and restore, members with roles, workspace search |
| References | `references` | Links from workspace pages to course blocks (with a video timestamp), checked against the reader's course access |
| Collaboration | `collaboration` | Hocuspocus/Yjs WebSocket at `/api/collab`: real-time page editing and presence, JWT plus membership check on connect, Yjs state stored per page in PostgreSQL |
| Discussion | `discussion` | Discussion messages on shared pages; reporting users, courses, blocks, pages or messages to the admins |
| Administration | `admin`, `audit` | User and course listing, suspend and restore, report review with actions, platform statistics; admin actions written to an audit log |

The real-time collaboration component is evaluated by `pnpm eval:collab`; method and results are in
[docs/COLLAB_EVAL.md](docs/COLLAB_EVAL.md).

## Architecture

```text
React web app (Vercel)
      │
      ├── REST /api ───────────> NestJS API (Render)
      │                           Auth / RBAC / LMS domains
      │                                  │
      │                                  ▼
      │                          PostgreSQL + Prisma
      │                                  ▲
      └── WebSocket /api/collab ─> Hocuspocus + Yjs (inside the NestJS app)
                                  shared pages / presence
```

Course videos and files are stored as URLs on their blocks; there is no file upload service.

```text
src/
├── config/                  # environment validation
├── health/                  # GET /health
├── infrastructure/database/ # Prisma service
├── generated/prisma/        # generated Prisma client (do not edit)
└── modules/<domain>/        # one NestJS module per domain (controller, service, dto, tests)
prisma/
├── models/*.prisma          # schema split by domain
└── migrations/              # every schema change ships as a migration
scripts/                     # dev seed, local reset, collaboration evaluation
test/                        # HTTP end-to-end tests against a real PostgreSQL database
```

## Technology

- NestJS 12 + TypeScript, REST API under `/api`, Swagger/OpenAPI at `/docs`
- PostgreSQL + Prisma 7 (migrations checked in CI)
- Hocuspocus 4 + Yjs for real-time collaboration
- `class-validator` DTOs with the global `ValidationPipe`, JWT access tokens + refresh-token rotation
- Vitest (unit) + Supertest (HTTP end-to-end), Biome, Husky + lint-staged + commitlint, pnpm, GitHub Actions

## Local Development

### Requirements

- Node.js **24 LTS** (see `.nvmrc`; CI uses the same version family)
- pnpm **12**
- PostgreSQL

Enable Corepack if needed:

```bash
corepack enable
```

Install dependencies:

```bash
pnpm install
```

Create a local environment file:

```bash
cp .env.example .env
```

PowerShell:

```powershell
Copy-Item .env.example .env
```

Set `DATABASE_URL` to your local PostgreSQL database, then apply the migrations and add the demo data:

```bash
pnpm db:deploy
pnpm db:seed:dev
```

Start the backend:

```bash
pnpm start:dev
```

### Local endpoints

```text
Frontend        http://localhost:3000
Backend         http://localhost:3001
Application API http://localhost:3001/api/*
Health          http://localhost:3001/health
Swagger         http://localhost:3001/docs
Collaboration   ws://localhost:3001/api/collab
```

The frontend should use `/api` as its API base and proxy that path to the backend during local development.

### Environment

```env
NODE_ENV=development
PORT=3001
CORS_ORIGIN=http://localhost:3000
SWAGGER_ENABLED=true
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/dath261_lms
JWT_ACCESS_SECRET=<a long random string>
```

All variables, including the production ones, are described in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Never commit real credentials or local `.env` files.

## Database Workflow

The selected persistence stack is PostgreSQL + Prisma.

Useful commands:

| Command | Purpose |
| --- | --- |
| `pnpm prisma:validate` | Validate Prisma configuration/schema |
| `pnpm prisma:generate` | Generate Prisma Client |
| `pnpm prisma:format` | Format the Prisma schema |
| `pnpm db:migrate` | Create/apply development migrations |
| `pnpm db:deploy` | Apply committed migrations in deployment |
| `pnpm db:check-migrations` | Fail if `prisma/` has changes with no migration (needs `SHADOW_DATABASE_URL`) |
| `pnpm db:seed:dev` | Add the demo accounts and sample data (safe to run again) |
| `pnpm db:reset:dev` | Wipe a local database, reapply migrations and reseed |
| `pnpm db:studio` | Open Prisma Studio |

Every schema change needs a migration (`pnpm db:migrate --name <change>`); CI checks this. Demo accounts, deployment and reset steps are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Do not create database entities speculatively. The reviewed Notion domain/data model drives Prisma models and migrations.

### Demo data

`pnpm db:seed:dev` adds four demo accounts, all with the password `password123`:

| Role | Email |
| --- | --- |
| Student | `student@dath261.dev` |
| Student | `classmate@dath261.dev` |
| Lecturer | `lecturer@dath261.dev` |
| Admin | `admin@dath261.dev` |

It also adds three courses (Algorithms and Databases published, Compilers draft), an auto-graded quiz,
a study-group workspace shared by the two students, and real demo media (a slides PDF, a handout PDF and
a 2:30 lecture video served from the frontend's `public/demo/`). Details, including the quiz answers, are
in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#demo-data).

## Quality Commands

| Command | Purpose |
| --- | --- |
| `pnpm start:dev` | Run NestJS in watch mode |
| `pnpm build` | Compile the backend into `dist/` (entry `dist/src/main.js`) |
| `pnpm start:prod` | Run the compiled backend |
| `pnpm typecheck` | Run TypeScript without emitting |
| `pnpm test` | Run unit tests (some use the test database below) |
| `pnpm test:e2e` | Run the HTTP end-to-end tests in `test/` |
| `pnpm eval:collab` | Run the real-time collaboration evaluation against a running backend |
| `pnpm test:cov` | Run tests with coverage |
| `pnpm lint` | Lint with Biome |
| `pnpm format` | Format with Biome |
| `pnpm check` | Run Biome checks |
| `pnpm run ci` | Run the complete local quality gate |

Tests need a PostgreSQL database `datn261_test` owned by a superuser `test` (password `test`) on
`localhost:5432`; see [CONTRIBUTING.md](CONTRIBUTING.md). CI runs Biome, Prisma validation, the
migration check, typecheck, unit and HTTP end-to-end tests, the build, and a start-up smoke test on a
freshly seeded database.

## Contribution Workflow

Coursework changes should remain individually traceable.

```text
Notion requirement / model
        ↓
GitHub issue
        ↓
feature branch
        ↓
focused Conventional Commits
        ↓
Pull Request
        ↓
CI + review
        ↓
main
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [RULESET.md](RULESET.md) before implementation work.
