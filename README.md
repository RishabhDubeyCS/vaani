# Vaani

Vaani is a Hinglish voice-first AI assistant that lets you create tasks and set
reminders using natural speech. Built with Sarvam AI, it makes everyday task
management simpler through voice-first interaction.

## Current state

The application (in [`web/`](web/README.md)) is a Next.js 16 app with:

- **Auth / multi-tenancy:** Clerk Organizations — every task belongs to the
  signed-in user's active organization; all org members share the workspace.
- **Database:** Neon PostgreSQL via Prisma ORM 7 (`@prisma/adapter-pg`).
  The initial `Task` schema and migration live in `web/prisma/`.
- **AI:** Sarvam chat is smoke-tested (`npm run sarvam:test`); speech-to-text,
  extraction and TTS are planned stages, not yet implemented.
- **API:** `GET/POST /api/tasks`, `GET/PATCH/DELETE /api/tasks/[id]` with
  `{ data }` / `{ error: { code, message } }` envelopes and bounded pagination
  (`?limit=&offset=`, default 100, max 200).

## Quick start

See [`web/README.md`](web/README.md) for Neon setup, environment variables,
Prisma migration commands, Clerk configuration and troubleshooting. In short:

```bash
cd web
cp .env.example .env.local   # fill in DATABASE_URL, DIRECT_URL, Clerk + Sarvam keys
npm install                   # also runs `prisma generate` (postinstall)
npx prisma migrate deploy     # apply the initial migration (uses DIRECT_URL)
npm run dev
```

> Migrations are only applied manually with real Neon credentials — never run
> them against a database you have not confirmed. Never commit `.env.local`.
