import "dotenv/config";
import { randomUUID, randomBytes } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import { toNodeHandler, fromNodeHeaders } from "better-auth/node";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { auth } from "./auth.js";
import { db } from "./db/index.js";
import { channels, followers, pieces, session, user } from "./db/schema.js";
import { sendMail } from "./mail.js";
import { setupDatabase } from "./setup.js";
import { esc, money, page } from "./views.js";

import { BASE_URL } from "./config.js";
const ADMINS = (process.env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

const app = express();
app.all("/api/auth/*splat", toNodeHandler(auth)); // before express.json()
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

const getUser = async (req: Request) =>
  (await auth.api.getSession({ headers: fromNodeHeaders(req.headers) }))?.user ?? null;

const needCurator = async (req: Request, res: Response, next: NextFunction) => {
  const u = await getUser(req);
  if (!u) return void res.status(401).json({ error: "Not signed in" });
  res.locals.user = u;
  next();
};
const needAdmin = async (req: Request, res: Response, next: NextFunction) => {
  const u = await getUser(req);
  if (!u || !ADMINS.includes(u.email.toLowerCase())) return void res.status(403).json({ error: "Admins only" });
  res.locals.user = u;
  next();
};

// --- Invites (admin, or later the agent, sends; Christopher approves) ---
app.post("/api/invites", needAdmin, async (req, res) => {
  const body = z.object({ email: z.email(), name: z.string().min(1) }).parse(req.body);
  const email = body.email.toLowerCase();
  await db.insert(user).values({ id: randomUUID(), name: body.name, email, emailVerified: false }).onConflictDoNothing();
  await auth.api.signInMagicLink({ body: { email, callbackURL: "/" }, headers: fromNodeHeaders(req.headers) });
  res.json({ invited: email });
});

// --- Curator: channels and pieces ---
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

app.post("/api/channels", needCurator, async (req, res) => {
  const b = z.object({ title: z.string().min(1), description: z.string().optional() }).parse(req.body);
  const slug = `${slugify(b.title)}-${randomBytes(2).toString("hex")}`;
  const [row] = await db.insert(channels).values({ id: randomUUID(), curatorId: res.locals.user.id, slug, ...b }).returning();
  res.status(201).json(row);
});

app.post("/api/channels/:id/pieces", needCurator, async (req, res) => {
  const b = z.object({
    title: z.string().min(1), description: z.string().optional(),
    priceCents: z.number().int().nonnegative().optional(), imageUrl: z.url(),
  }).parse(req.body);
  const [ch] = await db.select().from(channels)
    .where(and(eq(channels.id, req.params.id), eq(channels.curatorId, res.locals.user.id)));
  if (!ch) return void res.status(404).json({ error: "Channel not found" });
  const [row] = await db.insert(pieces).values({ id: randomUUID(), channelId: ch.id, ...b }).returning();
  res.status(201).json(row);
});

// --- Public: channel page ---
app.get("/c/:slug", async (req, res) => {
  const [ch] = await db.select().from(channels).where(eq(channels.slug, req.params.slug));
  if (!ch) return void res.status(404).send(page("Not found", `<div class="msg">No such channel.</div>`));
  const [curator] = await db.select({ name: user.name }).from(user).where(eq(user.id, ch.curatorId));
  const items = await db.select().from(pieces).where(eq(pieces.channelId, ch.id)).orderBy(desc(pieces.createdAt));
  const cards = items.map((p) => `<div class="card ${p.status}"><img src="${esc(p.imageUrl)}" alt="${esc(p.title)}" loading="lazy"><b>${esc(p.title)}</b><span>${p.status === "sold" ? "Sold" : esc(money(p.priceCents))}</span></div>`).join("");
  res.send(page(`${ch.title} — Curators Row`, `
    <header><div><h1>${esc(ch.title)}</h1><p>by ${esc(curator?.name ?? "")}</p>${ch.description ? `<p>${esc(ch.description)}</p>` : ""}</div>
    <form class="follow" method="post" action="/follow"><input type="hidden" name="channelId" value="${esc(ch.id)}"><input type="email" name="email" placeholder="your email" required><button>Follow</button></form></header>
    <div class="grid">${cards || `<div class="card"><span>Nothing here yet.</span></div>`}</div>`));
});

// --- Follow by email (no account) ---
app.post("/follow", async (req, res) => {
  const b = z.object({ channelId: z.string(), email: z.email() }).parse(req.body);
  const email = b.email.toLowerCase();
  const [ch] = await db.select().from(channels).where(eq(channels.id, b.channelId));
  if (!ch) return void res.status(404).send(page("Not found", `<div class="msg">No such channel.</div>`));
  const token = randomBytes(24).toString("hex");
  const [row] = await db.insert(followers).values({ id: randomUUID(), email, channelId: ch.id, token })
    .onConflictDoUpdate({ target: [followers.email, followers.channelId], set: { token } }).returning();
  const link = `${BASE_URL}/follow/confirm?token=${row.token}`;
  await sendMail(email, `Confirm: follow ${ch.title}`, `<p>One click to follow <b>${esc(ch.title)}</b> on Curators Row. You'll get an email when new pieces arrive.</p><p><a href="${link}">${link}</a></p>`);
  res.send(page("Check your email", `<div class="msg">Check your email to confirm.</div>`));
});

app.get("/follow/confirm", async (req, res) => {
  const token = String(req.query.token ?? "");
  const [row] = await db.update(followers).set({ confirmedAt: new Date() }).where(eq(followers.token, token)).returning();
  res.send(page("Following", `<div class="msg">${row ? "You're following. We'll email you when new pieces arrive." : "That link isn't valid."}</div>`));
});


// Health: DB reachable and migrated? Safe to expose (no data).
app.get("/healthz", async (_req, res) => {
  const out: Record<string, unknown> = { app: true, db: false, migrated: false, adminRowExists: false, mail: process.env.RESEND_API_KEY ? "resend" : "log-only" };
  try {
    await db.execute(sql`select 1`); out.db = true;
    const t = await db.execute(sql`select to_regclass('public."user"') as u`);
    out.migrated = Boolean((t.rows[0] as { u: string | null }).u);
    if (out.migrated && ADMINS.length) {
      const a = await db.select({ id: user.id }).from(user).where(inArray(sql`lower(${user.email})`, ADMINS)).limit(1);
      out.adminRowExists = a.length > 0;
    }
  } catch (e) { out.error = (e as Error).message.slice(0, 120); }
  res.status(out.db && out.migrated ? 200 : 503).json(out);
});

// --- Sign-in + admin pages (HTML) ---
const safeNext = (n: unknown) => (typeof n === "string" && /^\/[^/\\]/.test(n) ? n : "/");

app.get("/signin", (req, res) => {
  const next = safeNext(req.query.next);
  res.send(page("Sign in — Curators Row", `
    <header><h1>Curators Row</h1><p>Invite only. Enter the email you were invited with and we'll send a link. No password.</p></header>
    <div class="msg"><form id="f" class="follow"><input type="email" name="email" placeholder="your email" required autofocus><button>Send link</button></form><p id="out"></p></div>
    <script>
    document.getElementById('f').addEventListener('submit', async (e) => {
      e.preventDefault();
      const out = document.getElementById('out'); out.textContent = 'Sending…';
      const email = new FormData(e.target).get('email');
      try {
        const r = await fetch('/api/auth/sign-in/magic-link', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ email, callbackURL: ${JSON.stringify(next)} }) });
        out.textContent = r.ok ? 'If that email is invited, a link is on its way. Check your inbox.' : 'Something went wrong on our side (' + r.status + '). The site owner has been notified in the logs.';
      } catch { out.textContent = 'Could not send. Try again.'; }
    });
    </script>`));
});

app.get("/admin", async (req, res) => {
  const u = await getUser(req);
  if (!u) return void res.redirect("/signin?next=/admin");
  if (!ADMINS.includes(u.email.toLowerCase()))
    return void res.status(403).send(page("Not allowed", `<div class="msg">This account isn't an admin.</div>`));

  const rows = await db.select({
    id: user.id, name: user.name, email: user.email, createdAt: user.createdAt,
    lastSeen: sql<Date | null>`max(${session.createdAt})`,
    channels: sql<number>`(select count(*)::int from ${channels} where ${channels.curatorId} = ${user.id})`,
  }).from(user).leftJoin(session, eq(session.userId, user.id)).groupBy(user.id).orderBy(desc(user.createdAt));

  const fmt = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : "—");
  const list = rows.map((r) => `<div class="card"><b>${esc(r.name)}</b><span>${esc(r.email)}</span>
    <span>${r.lastSeen ? `last in ${fmt(r.lastSeen)}` : "not opened yet"} · ${r.channels} channel${r.channels === 1 ? "" : "s"}</span>
    <button class="resend" data-name="${esc(r.name)}" data-email="${esc(r.email)}">${r.lastSeen ? "Send new link" : "Resend invite"}</button></div>`).join("");

  res.send(page("Admin — Curators Row", `
    <header><div><h1>Curators Row · Admin</h1><p>Signed in as ${esc(u.email)}</p></div></header>
    <div class="msg"><h1>Invite a curator</h1>
      <form id="inv" class="follow"><input name="name" placeholder="name" required><input type="email" name="email" placeholder="email" required><button>Send invite</button></form>
      <p id="out"></p></div>
    <div class="grid">${list || `<div class="card"><span>No curators yet.</span></div>`}</div>
    <script>
    const out = document.getElementById('out');
    async function invite(name, email) {
      out.textContent = 'Sending…';
      const r = await fetch('/api/invites', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ name, email }) });
      const j = await r.json().catch(() => ({}));
      out.textContent = r.ok ? 'Invite sent to ' + j.invited : (j.error || 'Failed');
      return r.ok;
    }
    document.getElementById('inv').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      if (await invite(f.get('name'), f.get('email'))) setTimeout(() => location.reload(), 900);
    });
    document.querySelectorAll('.resend').forEach((b) => b.addEventListener('click', () => invite(b.dataset.name, b.dataset.email)));
    </script>`));
});

app.get("/", (_req, res) => void res.send(page("Curators Row", `<header><h1>Curators Row</h1><p>Invite only.</p></header>`)));

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError) return void res.status(400).json({ error: z.prettifyError(err) });
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
});

const port = Number(process.env.PORT ?? 3000);
await setupDatabase(ADMINS);
app.listen(port, () => console.log(`Curators Row on :${port}`));
