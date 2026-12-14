import "dotenv/config";
import { randomUUID, randomBytes } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import { toNodeHandler, fromNodeHeaders } from "better-auth/node";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { auth } from "./auth.js";
import { db } from "./db/index.js";
import { channels, followers, pieces, session, user } from "./db/schema.js";
import { mailDiagnostics, sendMail } from "./mail.js";
import { setupDatabase } from "./setup.js";
import { runDigest, startDigestScheduler } from "./digest.js";
import { IMG_PATH, deletePhoto, getPhoto, savePhoto, storageCheck, storageConfig, storageReady, thumbOf } from "./storage.js";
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
  await auth.api.signInMagicLink({ body: { email, callbackURL: "/me" }, headers: fromNodeHeaders(req.headers) });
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
    priceCents: z.number().int().nonnegative().optional(),
    imageUrl: z.union([z.url(), z.string().regex(IMG_PATH)]),
  }).parse(req.body);
  const [ch] = await db.select().from(channels)
    .where(and(eq(channels.id, req.params.id), eq(channels.curatorId, res.locals.user.id)));
  if (!ch) return void res.status(404).json({ error: "Channel not found" });
  const [row] = await db.insert(pieces).values({ id: randomUUID(), channelId: ch.id, ...b }).returning();
  res.status(201).json(row);
});

// --- Photos: upload (curators) and serve (public, cached forever; filenames are random UUIDs) ---
app.post("/api/upload", needCurator, express.raw({ type: ["image/*", "application/octet-stream"], limit: "25mb" }), async (req, res) => {
  if (!storageReady) return void res.status(503).json({ error: "Photo storage isn't set up yet" });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return void res.status(400).json({ error: "No photo received" });
  try { res.status(201).json({ imageUrl: await savePhoto(req.body) }); }
  catch { res.status(400).json({ error: "That file isn't a photo we can read. Try a JPG or PNG." }); }
});

app.get("/img/:file", async (req, res) => {
  if (!/^[0-9a-f-]{36}(-t)?\.jpg$/.test(req.params.file)) return void res.status(404).end();
  const f = await getPhoto(req.params.file);
  if (!f) return void res.status(404).end();
  res.set({ "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable" });
  if (f.length) res.set("Content-Length", String(f.length));
  f.body.pipe(res);
});

// --- Public: channel page ---
app.get("/c/:slug", async (req, res) => {
  const [ch] = await db.select().from(channels).where(eq(channels.slug, req.params.slug));
  if (!ch) return void res.status(404).send(page("Not found", `<div class="msg">No such channel.</div>`));
  const [curator] = await db.select({ name: user.name }).from(user).where(eq(user.id, ch.curatorId));
  const items = await db.select().from(pieces).where(eq(pieces.channelId, ch.id)).orderBy(desc(pieces.createdAt));
  const cards = items.map((p) => `<div class="card ${p.status}"><img src="${esc(thumbOf(p.imageUrl))}" alt="${esc(p.title)}" loading="lazy"><b>${esc(p.title)}</b><span>${p.status === "sold" ? "Sold" : esc(money(p.priceCents))}</span></div>`).join("");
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
  await db.insert(followers).values({ id: randomUUID(), email, channelId: ch.id, token: randomBytes(24).toString("hex") }).onConflictDoNothing();
  const [row] = await db.select().from(followers).where(and(eq(followers.email, email), eq(followers.channelId, ch.id)));
  const link = `${BASE_URL}/follow/confirm?token=${row.token}`;
  await sendMail(email, `Confirm: follow ${ch.title}`, `<p>One click to follow <b>${esc(ch.title)}</b> on Curators Row. You'll get an email when new pieces arrive.</p><p><a href="${link}">${link}</a></p>`);
  res.send(page("Check your email", `<div class="msg">Check your email to confirm.</div>`));
});

app.get("/follow/confirm", async (req, res) => {
  const token = String(req.query.token ?? "");
  const [row] = await db.update(followers).set({ confirmedAt: new Date() }).where(eq(followers.token, token)).returning();
  res.send(page("Following", `<div class="msg">${row ? "You're following. We'll email you when new pieces arrive." : "That link isn't valid."}</div>`));
});


// --- Curator home: API ---
app.get("/api/me", needCurator, async (_req, res) => {
  const u = res.locals.user;
  const chs = await db.select().from(channels).where(eq(channels.curatorId, u.id)).orderBy(desc(channels.createdAt));
  const out = [];
  for (const c of chs) {
    const ps = await db.select().from(pieces).where(eq(pieces.channelId, c.id)).orderBy(desc(pieces.createdAt));
    out.push({ ...c, pieces: ps });
  }
  res.json({ id: u.id, name: u.name, email: u.email, isAdmin: ADMINS.includes(u.email.toLowerCase()), storageReady, channels: out });
});

app.patch("/api/me", needCurator, async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
  await db.update(user).set({ name: b.name }).where(eq(user.id, res.locals.user.id));
  res.json({ name: b.name });
});

const ownedPiece = async (pieceId: string, curatorId: string) => {
  const [row] = await db.select({ id: pieces.id }).from(pieces)
    .innerJoin(channels, eq(channels.id, pieces.channelId))
    .where(and(eq(pieces.id, pieceId), eq(channels.curatorId, curatorId)));
  return row ?? null;
};

app.patch("/api/pieces/:id", needCurator, async (req, res) => {
  const b = z.object({ status: z.enum(["available", "sold"]) }).parse(req.body);
  if (!(await ownedPiece(req.params.id, res.locals.user.id))) return void res.status(404).json({ error: "Piece not found" });
  const [row] = await db.update(pieces).set({ status: b.status }).where(eq(pieces.id, req.params.id)).returning();
  res.json(row);
});

app.delete("/api/pieces/:id", needCurator, async (req, res) => {
  if (!(await ownedPiece(req.params.id, res.locals.user.id))) return void res.status(404).json({ error: "Piece not found" });
  const [gone] = await db.delete(pieces).where(eq(pieces.id, req.params.id)).returning({ imageUrl: pieces.imageUrl });
  if (gone) await deletePhoto(gone.imageUrl);
  res.json({ deleted: true });
});

// --- Curator home: page (rendered client-side from /api/me; all text via textContent) ---
app.get("/me", async (req, res) => {
  const u = await getUser(req);
  if (!u) return void res.redirect("/signin?next=/me");
  const isAdmin = ADMINS.includes(u.email.toLowerCase());
  res.send(page("Your channels — Curators Row", `
    <header><div><h1>Curators Row</h1><p>${esc(u.email)}</p></div><nav>${isAdmin ? `<a href="/admin">Admin</a>` : ""}</nav></header>
    <div class="msg"><h1>Your name</h1><p>Shown on every channel you publish.</p>
      <form id="nameForm" class="follow"><input id="nameInput" required maxlength="80"><button>Save</button></form><p id="nameOut"></p></div>
    <div class="msg" style="border-top:1px solid #ddd"><h1>New channel</h1>
      <form id="chForm" class="stack"><input name="title" placeholder="Channel title, e.g. Walnut &amp; Brass" required>
        <input name="description" placeholder="One line about it (optional)"><button>Create channel</button></form><p id="chOut"></p></div>
    <div id="channels"></div>
    <script>
    const h = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); }
      for (const c of kids.flat()) if (c != null) e.append(c); return e; };
    async function api(method, url, body) {
      const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('Error ' + r.status));
      return j;
    }
    const money = (c) => c == null ? '' : '$' + (c / 100).toLocaleString('en-US');
    const thumb = (u) => (u.startsWith('/img/') && u.endsWith('.jpg')) ? u.slice(0, -4) + '-t.jpg' : u;
    let ME = { storageReady: false };

    function pieceRow(p, reload) {
      return h('div', { class: 'prow' },
        h('img', { src: thumb(p.imageUrl), alt: '' }),
        h('div', {}, h('b', {}, p.title), h('small', {}, p.status === 'sold' ? 'Sold' : money(p.priceCents) || 'No price')),
        h('div', { class: 'acts' },
          h('button', { class: 'ghost', onclick: async () => { await api('PATCH', '/api/pieces/' + p.id, { status: p.status === 'sold' ? 'available' : 'sold' }); reload(); } }, p.status === 'sold' ? 'Mark available' : 'Mark sold'),
          h('button', { class: 'ghost', onclick: async () => { if (confirm('Delete "' + p.title + '"?')) { await api('DELETE', '/api/pieces/' + p.id); reload(); } } }, 'Delete')));
    }

    function addPieceForm(ch, reload) {
      const out = h('p', {});
      const preview = h('img', { class: 'preview', alt: '', hidden: '' });
      const file = h('input', { name: 'photo', type: 'file', accept: 'image/*', required: '', onchange: () => {
        const f = file.files[0]; if (!f) return; preview.src = URL.createObjectURL(f); preview.hidden = false; } });
      const f = h('form', { class: 'stack', onsubmit: async (e) => {
        e.preventDefault(); const d = new FormData(f); const btn = f.querySelector('button'); btn.disabled = true;
        const price = parseFloat(d.get('price'));
        try {
          let imageUrl = d.get('imageUrl');
          if (ME.storageReady) {
            const photo = file.files[0]; out.textContent = 'Uploading photo…';
            const up = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': photo.type || 'application/octet-stream' }, body: photo });
            const uj = await up.json().catch(() => ({})); if (!up.ok) throw new Error(uj.error || 'Upload failed');
            imageUrl = uj.imageUrl;
          }
          out.textContent = 'Saving…';
          await api('POST', '/api/channels/' + ch.id + '/pieces', { title: d.get('title'), imageUrl,
            description: d.get('description') || undefined, priceCents: isNaN(price) ? undefined : Math.round(price * 100) });
          reload();
        } catch (err) { out.textContent = err.message; btn.disabled = false; }
      } },
        h('input', { name: 'title', placeholder: 'Title', required: '' }),
        ME.storageReady ? file : h('input', { name: 'imageUrl', type: 'url', placeholder: 'Photo link (https://…)', required: '' }),
        ME.storageReady ? preview : null,
        h('input', { name: 'price', type: 'number', min: '0', step: '0.01', placeholder: 'Price in dollars (optional)', inputmode: 'decimal' }),
        h('input', { name: 'description', placeholder: 'Details (optional)' }),
        h('button', {}, 'Add piece'), out);
      return h('details', {}, h('summary', {}, '+ Add a piece'), f);
    }

    async function render() {
      const me = await api('GET', '/api/me'); ME = me;
      document.getElementById('nameInput').value = me.name;
      const root = document.getElementById('channels'); root.replaceChildren();
      if (!me.channels.length) root.append(h('div', { class: 'msg' }, h('small', {}, 'No channels yet. Create your first one above.')));
      for (const ch of me.channels) {
        root.append(h('section', { class: 'chan' },
          h('div', { class: 'chead' }, h('div', {}, h('h1', {}, ch.title), ch.description ? h('small', {}, ch.description) : null),
            h('a', { href: '/c/' + ch.slug, target: '_blank' }, 'View public page ↗')),
          addPieceForm(ch, render),
          ...ch.pieces.map((p) => pieceRow(p, render)),
          ch.pieces.length ? null : h('small', { class: 'empty' }, 'Nothing in this channel yet.')));
      }
    }

    document.getElementById('nameForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const out = document.getElementById('nameOut');
      try { const r = await api('PATCH', '/api/me', { name: document.getElementById('nameInput').value }); out.textContent = 'Saved as ' + r.name; }
      catch (err) { out.textContent = err.message; }
    });
    document.getElementById('chForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const d = new FormData(e.target); const out = document.getElementById('chOut');
      try { await api('POST', '/api/channels', { title: d.get('title'), description: d.get('description') || undefined }); e.target.reset(); out.textContent = ''; render(); }
      catch (err) { out.textContent = err.message; }
    });
    render();
    </script>`, "narrow"));
});

// --- Unsubscribe: GET shows a button (mail scanners can't unsubscribe people by prefetching);
// POST does it, and also serves one-click unsubscribe from Gmail/Apple Mail. ---
app.get("/unsubscribe", async (req, res) => {
  const token = String(req.query.token ?? "");
  const [row] = await db.select({ title: channels.title }).from(followers)
    .innerJoin(channels, eq(channels.id, followers.channelId)).where(eq(followers.token, token));
  if (!row) return void res.send(page("Unsubscribed", `<div class="msg">You're not subscribed to this channel.</div>`));
  res.send(page("Unsubscribe", `<div class="msg"><h1>Unsubscribe from ${esc(row.title)}?</h1>
    <form method="post" action="/unsubscribe?token=${esc(token)}"><button>Yes, unsubscribe</button></form></div>`));
});
app.post("/unsubscribe", async (req, res) => {
  const token = String(req.query.token ?? req.body?.token ?? "");
  if (token) await db.delete(followers).where(eq(followers.token, token));
  res.send(page("Unsubscribed", `<div class="msg">You've been unsubscribed. No more emails from that channel.</div>`));
});

// Admin: send the digest now (useful for testing and after a long pause).
app.post("/api/admin/digest", needAdmin, async (_req, res) => res.json(await runDigest()));

// Health: DB reachable and migrated? Safe to expose (no data).
app.get("/healthz", async (_req, res) => {
  const out: Record<string, unknown> = { app: true, db: false, migrated: false, adminRowExists: false };
  try {
    await db.execute(sql`select 1`); out.db = true;
    const t = await db.execute(sql`select to_regclass('public."user"') as u`);
    out.migrated = Boolean((t.rows[0] as { u: string | null }).u);
    if (out.migrated && ADMINS.length) {
      const a = await db.select({ id: user.id }).from(user).where(inArray(sql`lower(${user.email})`, ADMINS)).limit(1);
      out.adminRowExists = a.length > 0;
    }
  } catch (e) { out.error = (e as Error).message.slice(0, 120); }
  out.mail = await mailDiagnostics();
  out.storage = { found: storageConfig(), bucket: await storageCheck() };
  res.status(out.db && out.migrated ? 200 : 503).json(out);
});

// --- Sign-in + admin pages (HTML) ---
const safeNext = (n: unknown) => (typeof n === "string" && /^\/[^/\\]/.test(n) ? n : "/me");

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
    </script>`, "narrow"));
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
  const list = rows.map((r) => `<div class="row"><div><b>${esc(r.name)}</b><small>${esc(r.email)}</small>
    <small>${r.lastSeen ? `last in ${fmt(r.lastSeen)}` : "invite not opened yet"} · ${r.channels} channel${r.channels === 1 ? "" : "s"}</small></div>
    <button class="resend" data-name="${esc(r.name)}" data-email="${esc(r.email)}">${r.lastSeen ? "Send new link" : "Resend invite"}</button></div>`).join("");

  res.send(page("Admin — Curators Row", `
    <header><div><h1>Curators Row · Admin</h1><p>Signed in as ${esc(u.email)}</p></div><nav><a href="/me">My channels</a></nav></header>
    <div class="msg"><h1>Invite a curator</h1>
      <p><button id="digest" class="ghost">Send today's follower digest now</button></p>
      <form id="inv" class="follow"><input name="name" placeholder="name" required><input type="email" name="email" placeholder="email" required><button>Send invite</button></form>
      <p id="out"></p></div>
    <div class="rows">${list || `<div class="row"><small>No curators yet.</small></div>`}</div>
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
    document.getElementById('digest').addEventListener('click', async () => {
      out.textContent = 'Sending…'; const r = await fetch('/api/admin/digest', { method: 'POST' }); const j = await r.json().catch(() => ({}));
      out.textContent = r.ok ? 'Digest: ' + j.pieces + ' new piece(s) in ' + j.channels + ' channel(s), ' + j.emails + ' email(s) sent' + (j.failed ? ', ' + j.failed + ' failed' : '') : (j.error || 'Failed');
    });
    document.querySelectorAll('.resend').forEach((b) => b.addEventListener('click', () => invite(b.dataset.name, b.dataset.email)));
    </script>`, "narrow"));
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
startDigestScheduler();
