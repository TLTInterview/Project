# ProjectHub security challenge

This copy of ProjectHub has security defects and Kanban board bugs planted in it. Your job is to find them, prove each one, and fix it without breaking the app.

## The rules

1. **The frontend must keep working.** Every screen and flow must still work after your fix, for all three roles: Admin, Team Lead and Employee. A fix that breaks a legitimate flow doesn't count.
2. **Fix the cause, not the symptom.** For example, hiding a button in the UI does not fix a missing server-side check.
3. **Only attack your own local instance.** Don't point any of this at a shared or production environment.
4. Keep the existing behaviour described in the README and in *Project Management System: Final Requirements v1.0*. That document is the source of truth for who is allowed to do what (see its permission matrix).

## What is planted

There are **30 findings** in total.

**Security (24):**

| Severity | Count |
|---|---|
| Critical | 10 |
| High | 7 |
| Medium | 3 |
| Low | 4 |

**Kanban board (6):** functional bugs on the project board. They don't crash anything, but the board doesn't do what a user expects. Test it the way a real team would: drag cards around, manage columns, filter, edit tasks, and use the keyboard only.

The security findings are spread across the API (`server/`), the web app (`web/`) and the configuration (`.env.example`, `docker-compose.yml`, the seed script). Some can be exploited with a single request. Others only show up when you read the code against the permission matrix.

Categories to think about: authentication and sessions, authorization (role checks and project membership), injection, cross-site scripting, information disclosure, unsafe defaults, and missing hardening.

## Getting it running

Follow the README. In short:

```bash
cp .env.example .env              # set the passwords
docker compose up -d --build
docker compose exec server npm run db:seed:demo
```

To run it without Docker, start PostgreSQL yourself, then run `npm install`, `npx prisma migrate deploy` and `npm run db:seed:demo` in `server/`. After that, run `npm run dev` in both `server/` and `web/`.

Demo accounts (password `Demo!Pass2026`):

| Email | Role |
|---|---|
| lead@example.local | Team Lead (Customer Portal) |
| lead2@example.local | Team Lead (HR App) |
| anna@example.local | Employee (both projects) |
| kenji@example.local | Employee (Customer Portal only) |
| sofia@example.local | Employee |

The Admin account comes from `ADMIN_EMAIL` and `ADMIN_PASSWORD` in your `.env`.

Useful tools: your browser's dev tools, `curl` or Postman, Burp or ZAP, and a Socket.IO client.

## What to hand in

For each finding, send one entry with:

- **Title and severity**: your own assessment. Mark board bugs as "Functional".
- **Location**: the file and line(s).
- **Proof**: the exact request(s) or steps, run as which user, and what happened.
- **Impact**: what an attacker gains.
- **Fix**: a commit or diff, plus a note on how you checked the frontend still works.

Do one finding per commit, so each fix can be reviewed on its own.
