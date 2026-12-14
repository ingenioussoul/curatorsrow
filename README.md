# Curators Row

Invite-only home furnishings. Curators keep **channels** (Are.na-style collections of pieces). Buyers browse publicly and **follow by email**; nobody has a password.

- Stack: Express 5, Better Auth (magic link, sign-up disabled), Drizzle + Neon Postgres, Resend, Railway bucket for photos (S3-compatible, served through the app), Stripe (not wired yet).
- Deploy: push to GitHub, Railway auto-deploys. No `railway up`.

## Run
    cp .env.example .env   # fill in DATABASE_URL etc.
    npm run dev

## Flow
- `POST /api/invites` (admin only, `ADMIN_EMAILS`) creates a curator and emails a magic link. Sessions last ~180 days.
- `POST /api/channels`, `POST /api/channels/:id/pieces` (curator session).
- `GET /c/:slug` public channel page. `POST /follow` then `/follow/confirm?token=` for email follow.
- On boot the app applies migrations and creates a user row for each `ADMIN_EMAILS` address, so there are no manual database steps. After changing `src/db/schema.ts`, run `npm run db:generate` and commit the new file in `drizzle/`.
- Without `RESEND_API_KEY`, emails print to the server log.

## Not built yet
Stripe checkout, image upload (pieces take an image URL), new-piece notification emails, curator dashboard UI, the invite agent.
