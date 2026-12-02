# ProjectHub by Thoughtline Digital: on-premise project management

ProjectHub is a web app where Admins create projects and assign a Team Lead, Team Leads build their teams and run a Kanban board, and Employees work only in the projects they belong to. It includes comments with @mentions, time tracking, in-app notifications and role-based dashboards.

This is **Phase 1 (MVP)** of *Project Management System: Final Requirements v1.0*.

| Layer | Choice |
|---|---|
| Frontend | React 19 + TypeScript (Vite), TanStack Query, dnd-kit, Plus Jakarta Sans (bundled locally, no CDN) |
| Backend | NestJS 11 (Node), Prisma 6, Socket.IO for live board and notification updates |
| Database | PostgreSQL 16 |
| Deployment | Docker Compose: Postgres, API, Nginx (internal TLS), daily `pg_dump` backups |

The app has no dependency on any external cloud service.

---

## Run it locally (development)

Requires Node 22+ and Docker.

```bash
npm run install:all          # install server + web dependencies
npm run db:up                # start PostgreSQL on 127.0.0.1:5432
cp server/.env.example server/.env   # only if server/.env does not exist yet
npm run db:migrate           # create the schema
npm run db:seed:demo         # first Admin + demo users and a sample project
npm run dev:server           # API on http://localhost:3000
npm run dev:web              # app on http://localhost:5173
```

Sign in at http://localhost:5173:

| Account | Password | Role |
|---|---|---|
| `admin@example.local` | `ChangeMe!2026` (from `server/.env`) | Admin (asked to change password on first sign-in) |
| `lead@example.local` | `Demo!Pass2026` | Team Lead of PORTAL |
| `anna@example.local`, `kenji@example.local`, `sofia@example.local` | `Demo!Pass2026` | Employees |

Use `npm run db:seed` (without `:demo`) to create only the first Admin.

## Deploy on-premise

1. Copy `.env.example` to `.env` and set real values for the database password and the first Admin's email and password.
2. Put your internal TLS certificate and key in `deploy/certs/server.crt` and `deploy/certs/server.key`.
3. Start everything:
   ```bash
   docker compose --profile app up -d --build
   ```
   On start the API applies pending migrations and makes sure the first Admin exists.
4. Open `https://<your-host>/`. Health check: `https://<your-host>/api/health`.

### Backups and restore

The `backup` service writes a compressed `pg_dump` to `BACKUP_DIR` (default `./backups`) once a day. It deletes dumps older than `BACKUP_RETENTION_DAYS` (default 14). Point `BACKUP_DIR` at a share on a separate server.

To restore a backup:

```bash
docker compose --profile app stop server
docker compose exec -T db pg_restore -U pm -d pm --clean --if-exists < backups/pm-YYYYMMDD-HHMMSS.dump
docker compose --profile app start server
```

Test a restore into a scratch database regularly.

## How the requirements map to the code

| Requirement | Where |
|---|---|
| Access rule: Employees never see a project or anything in it unless they are a member. Enforced on the server for every request. | `server/src/common/access.service.ts`. Every project, task, comment and time route goes through it. Non-members get a 404, so they can't tell the project exists. |
| One role per user, Admin-only user management, deactivation keeps history | `server/src/users/users.controller.ts`. A role change is blocked while the user still leads projects or belongs to them. |
| Login with hashing, session timeout, lockout | bcrypt passwords and server-side sessions with an idle timeout (default 30 min) and a maximum lifetime of 12 h. The account locks after 5 failed attempts. See `auth/`. |
| Password reset by an Admin, forced change on next sign-in | `POST /api/users/:id/reset-password` and the Account page |
| Assignment flow: reassigning the lead revokes the old lead's access; removing a member flags their open tasks for reassignment | `server/src/projects/projects.controller.ts` |
| Kanban: default columns; add, rename, reorder or remove columns (only when empty); WIP limits; any member can move any task | `server/src/projects` (columns), `server/src/tasks`, `web/src/pages/Board.tsx` |
| Tasks: fields, comments (threaded, @mentions), history | `server/src/tasks`, `web/src/pages/TaskDrawer.tsx` |
| Time tracking: timer or manual entry, one running timer per user (enforced by a database index), long-running timers flagged for correction, edit rules per role, audit trail | `server/src/time`, `web/src/components/TimerChip.tsx` |
| In-app notifications: assignment, @mention, comment, due soon or overdue (hourly check) | `server/src/notifications` |
| Role-based dashboards, project health (On Track, At Risk, Delayed) | `server/src/dashboard`, `server/src/projects/project-stats.ts` |
| Activity log, soft delete, health endpoint, migrations | `ActivityLog` model, `deletedAt` columns, `/api/health`, `server/prisma/migrations` |

Tasks in a board's **last column** count as done for progress, health and "open task" figures.

## Not in Phase 1 yet

These are planned for Phases 2 and 3 of the requirements:

- milestones, releases and versioned requirement documents
- file attachments (MinIO)
- timesheet reports and CSV or Excel export
- locking old time entries
- dashboard filters
- LDAP or SSO
- email notifications

The release-status notification also waits for Releases in Phase 2.

The open items in section 10 of the requirements still need a decision: server sizing, LDAP from day one, backup location, time-entry approval, and column templates.

## Branding

The company logo is `web/public/thoughtline-logo.png`; the product and company names are `APP_NAME` and `COMPANY_NAME` in `web/src/components/Layout.tsx`; colours are the tokens at the top of `web/src/styles.css`. The current logo was extracted from a low-resolution screenshot. Replace it with the original artwork (preferably SVG) for sharp rendering on high-DPI screens.
