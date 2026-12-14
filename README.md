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

## Photos
Curators pick a photo; the app orients it, strips location/camera data, stores a 1600px and a 600px JPEG in the Railway bucket, and serves them from `/img/…` on your own domain. Connect the bucket to the service with Railway variable references. Accepted names: endpoint `S3_ENDPOINT` / `AWS_ENDPOINT_URL_S3` / `AWS_ENDPOINT_URL`; bucket `S3_BUCKET` / `AWS_S3_BUCKET_NAME` / `BUCKET`; keys `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY`. `/healthz` shows which were found. Without them the add-piece form falls back to pasting a link.

## Sample data
`/admin` has Add / Remove sample data buttons: 2 sample curators, 3 channels, 24 pieces using public-domain images from The Met's Open Access collection. Sample curators use `@sample.invalid` addresses (undeliverable), are hidden from the invite list, and are never emailed. Removing them deletes only sample content. The home page (`/`) lists all channels.

## Follower emails
One digest per channel per day (default 5pm America/Chicago; set `DIGEST_HOUR` / `DIGEST_TZ`). Each follower gets one email with the pieces added since they followed. Pieces are marked announced before sending, so nothing is ever sent twice. Every email has a one-click unsubscribe. Admins can send it immediately from `/admin`.

## Not built yet
Stripe checkout, the invite agent, and a visual design pass.
