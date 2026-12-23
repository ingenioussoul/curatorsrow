# Curators Row

Invite-only home furnishings. Curators keep **collections** of pieces (called `channels` in the code, database and API). Buyers browse publicly and **follow by email**; nobody has a password.

- Stack: Express 5, Better Auth (magic link, sign-up disabled), Drizzle + Neon Postgres, Resend, Railway bucket for photos (S3-compatible, served through the app), Stripe Connect (see Payments).
- Deploy: push to GitHub, Railway auto-deploys. No `railway up`.

## Paused
Since December 2026 visitors see a single "paused" page and the daily follower email is held. Signed-in curators and admins still see everything, and private buy links, orders, refunds and unsubscribe keep working. Nothing is deleted. To reopen, set `PAUSED=off` in Railway.

## Run
    cp .env.example .env   # fill in DATABASE_URL etc.
    npm run dev

## Flow
- `POST /api/invites` (admin only, `ADMIN_EMAILS`) creates a curator and emails a magic link. Sessions last ~180 days.
- `POST /api/channels`, `POST /api/channels/:id/pieces` (curator session).
- `GET /` lists the collections, and `GET /curator/:handle` one curator's. Each is a stack of cards, with the edges of up to two more pieces behind the cover: in columns on wider screens, in a row you swipe on phones (700px and under).
- `GET /c/:slug` public channel page. On phones (700px and under) the pieces are a stacked deck of rounded 5:7 cards: swipe left and the top card goes to the bottom, swipe right and the last one comes back; wider screens lay the cards out in columns. `POST /follow` then `/follow/confirm?token=` for email follow.
- On boot the app applies migrations and creates a user row for each `ADMIN_EMAILS` address, so there are no manual database steps. After changing `src/db/schema.ts`, run `npm run db:generate` and commit the new file in `drizzle/`.
- Without `RESEND_API_KEY`, emails print to the server log.

## Photos
Curators pick up to 6 photos per piece, the first being the cover; the app orients each one, strips location/camera data, stores a 1600px and a 600px JPEG in the Railway bucket, and serves them from `/img/…` on your own domain. Connect the bucket to the service with Railway variable references. Accepted names: endpoint `S3_ENDPOINT` / `AWS_ENDPOINT_URL_S3` / `AWS_ENDPOINT_URL`; bucket `S3_BUCKET` / `AWS_S3_BUCKET_NAME` / `BUCKET`; keys `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY`. `/healthz` shows which were found. Without them the add-piece form falls back to pasting a link. Backgrounds are removed only when the curator ticks the box.

## People
`/people` (signed-in curators only, in the menu) lists who we work with and recommend, in one list ordered by what they do, with a search box that finds a name or a service. Admins add, edit and remove people on the page itself, each with an optional photo or logo shown as a square on the left; without one, a block of the mat colour holds its place. The shipping tip in Add a piece links to the Shipping group.

An admin can invite a partner from the edit form (by email, or by text from their own phone). Partners sign in like curators do but get only `/partner`, where they edit their own name, photo, note and contact details; changes show right away. What they do, and who is listed, stays with the admin. Partner accounts have `user.partner = true` and are refused everywhere a curator is expected; removing access or the person deletes the account. A curator can also be linked to an entry and keeps the Studio.

## Sample data
`/admin` shows a Remove samples button while there are samples. An admin can add them with `POST /api/admin/sample`: 2 sample curators, 3 channels, 24 pieces using public-domain images from The Met's Open Access collection. Sample curators use `@sample.invalid` addresses (undeliverable), are hidden from the invite list, and are never emailed. Removing them deletes only sample content. The home page (`/`) lists all channels.

## Follower emails
One digest per channel per day (default 5pm America/Chicago; set `DIGEST_HOUR` / `DIGEST_TZ`). Each follower gets one email with the pieces added since they followed. Pieces are marked announced before sending, so nothing is ever sent twice. Every email has a one-click unsubscribe. Admins can send it immediately from `/admin`.

## Payments (Stripe Connect)

There is no Buy button. Every piece page has an "Inquire about this piece" form; inquiries land in `/admin` under Inquiries. Sending an invitation emails the buyer a private `/buy/<token>` link and holds the piece for them for 48 hours at its listed price. Declining releases the hold. The buyer pays on Stripe; the money goes to the curator's connected Stripe account and Curators Row keeps `PLATFORM_FEE_PERCENT` (default 25) of the piece price; shipping goes entirely to the curator. Curators connect their bank once from `/me` ("Set up payouts"). Each piece has a flat shipping price (0 = free). A piece is marked sold when payment succeeds; if the hold ends unpaid, it goes back to available.

Railway variables (never commit these):
- `STRIPE_SECRET_KEY` — test key first (`sk_test_…`), live key when ready
- `STRIPE_WEBHOOK_SECRET` — from the webhook endpoint below
- `PLATFORM_FEE_PERCENT` — optional

In the Stripe dashboard: enable **Connect** (Express accounts), then add a webhook endpoint `https://curatorsrow.com/api/stripe/webhook` listening to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`. `/healthz` shows whether the key and secret are found.
