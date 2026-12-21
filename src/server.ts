import "dotenv/config";
import { randomUUID, randomBytes } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import { toNodeHandler, fromNodeHeaders } from "better-auth/node";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import QRCode from "qrcode";
import { auth, linkCatchers } from "./auth.js";
import { db } from "./db/index.js";
import { channels, followers, inquiries, orders, payoutAccounts, pieces, session, settings, user, verification } from "./db/schema.js";
import { mailDiagnostics, sendMail } from "./mail.js";
import { setupDatabase } from "./setup.js";
import { runDigest, startDigestScheduler } from "./digest.js";
import { SAMPLE_DOMAIN, addSample, fillSamplePhotos, removeSample, sampleStatus } from "./sample.js";
import { IMG_FILE, IMG_PATH, deletePhoto, getPhoto, reframePhoto, refitCutout, saveCutout, savePhoto, storageCheck, storageConfig, storageReady, thumbOf } from "./storage.js";
import { CLIENT_JS, ICON, esc, heartBtn, markFollowing, money, page, tile, wall } from "./views.js";
import { button, emailShell, p as para } from "./emailTemplate.js";
import { finePrintPage } from "./policies.js";
import { fetchPublic, readPreview } from "./unfurl.js";
import { standardPage, welcomePage, WELCOME_DEFAULT, type WelcomeCopy } from "./standard.js";
import { payoutStatus, paymentsRouter, stripeWebhook } from "./payments.js";
import { FEE_PERCENT, stripeReady, stripeTestMode, webhookReady } from "./stripe.js";

import { BASE_URL } from "./config.js";
const ADMINS = (process.env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

const app = express();
app.set("trust proxy", 1); // behind Railway: req.ip is the visitor, not the proxy
app.all("/api/auth/*splat", toNodeHandler(auth)); // before express.json()
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), stripeWebhook); // raw body, before json
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

const getUser = async (req: Request) =>
  (await auth.api.getSession({ headers: fromNodeHeaders(req.headers) }))?.user ?? null;

app.use(paymentsRouter((req) => getUser(req), (email) => ADMINS.includes(email.toLowerCase())));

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

// --- Homes: inquire-only listings, referred to the listing agent through Christopher's brokerage.
// Hidden from everyone but admins until an admin turns the Homes switch on.
// Sold pieces go after everything still for sale; order is otherwise kept.
const soldLast = <T extends { status: string | null }>(ps: T[]) => [...ps.filter((x) => x.status !== "sold"), ...ps.filter((x) => x.status === "sold")];
const BROKERAGE = "TX Referral Alliance, Inc.";
const LICENSE = "0798075"; // Christopher's Texas real estate license
const HOST = process.env.HOST_NAME ?? "Christopher"; // the person every piece inquiry goes to
const REFERRAL_FORM = "https://www.txreferralalliance.com/need-to-place-a-referral-click-here";
const isAdminUser = (u: { email: string } | null) => !!u && ADMINS.includes(u.email.toLowerCase());
const homesOn = async () => (await db.select().from(settings).where(eq(settings.key, "homes")))[0]?.value === "on";
const welcomeCopy = async (): Promise<WelcomeCopy> => {
  try { const v = (await db.select().from(settings).where(eq(settings.key, "welcome")))[0]?.value; return { ...WELCOME_DEFAULT, ...(v ? JSON.parse(v) : {}) }; }
  catch { return WELCOME_DEFAULT; }
};
// Public pages show only approved pieces and finds.
const live = eq(pieces.approval, "approved");
const tileSub = (p: { kind: string; status: string | null; priceCents: number | null; sourceName: string | null }, home = false) =>
  p.kind === "find" ? (p.sourceName ? `Found at ${p.sourceName}` : "A find") : p.status === "sold" ? "Sold" : !home && p.priceCents == null ? "Not for sale" : money(p.priceCents);
const canSeeHomes = async (req: Request) => (await homesOn()) || isAdminUser(await getUser(req));
const homeLine = (p: { beds: number | null; baths: string | null; sqft: number | null }) =>
  [p.beds != null ? `${p.beds} bed` : "", p.baths ? `${p.baths} bath` : "", p.sqft != null ? `${p.sqft.toLocaleString("en-US")} sq ft` : ""].filter(Boolean).join(" · ");

// Per-visitor rate limit (in memory): at most `max` hits per hour for each key.
const limiter = (max: number) => {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now(); const recent = (hits.get(key) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= max) { hits.set(key, recent); return true; }
    recent.push(now); hits.set(key, recent); return false;
  };
};
const tooManyAsks = limiter(5); // piece and home inquiries
const tooManyFollows = limiter(10); // follow confirmations sent

// --- Invites (admin only) ---
app.post("/api/welcome", needAdmin, async (req, res) => {
  const b = req.body ?? {}, c: Record<string, string> = {};
  for (const k of Object.keys(WELCOME_DEFAULT)) if (typeof b[k] === "string" && b[k].trim()) c[k] = b[k].trim().slice(0, 3000);
  const value = JSON.stringify(c);
  await db.insert(settings).values({ key: "welcome", value }).onConflictDoUpdate({ target: settings.key, set: { value } });
  res.json({ ok: true });
});

app.post("/api/invites", needAdmin, async (req, res) => {
  const body = z.object({ email: z.email(), name: z.string().min(1), via: z.enum(["email", "text"]).optional(), note: z.string().trim().max(1000).optional() }).parse(req.body);
  const email = body.email.toLowerCase();
  await db.insert(user).values({ id: randomUUID(), name: body.name, email, emailVerified: false, inviteNote: body.note || null }).onConflictDoNothing();
  if (body.note) await db.update(user).set({ inviteNote: body.note }).where(eq(user.email, email));
  // "text": keep the link and hand it back, so the admin texts it from their own phone.
  let link: string | undefined;
  if (body.via === "text") linkCatchers.set(email, (url) => { link = url; });
  try {
    await auth.api.signInMagicLink({ body: { email, callbackURL: "/me" }, headers: fromNodeHeaders(req.headers) });
  } finally {
    linkCatchers.delete(email);
  }
  res.json({ invited: email, link });
});

// --- Curator: channels and pieces ---
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

app.post("/api/channels", needCurator, async (req, res) => {
  const b = z.object({ title: z.string().min(1), description: z.string().optional(), kind: z.enum(["pieces", "homes"]).optional() }).parse(req.body);
  if (b.kind === "homes" && !isAdminUser(res.locals.user)) return void res.status(403).json({ error: "Only an admin can create a homes channel." });
  const slug = `${slugify(b.title)}-${randomBytes(2).toString("hex")}`;
  const [row] = await db.insert(channels).values({ id: randomUUID(), curatorId: res.locals.user.id, slug, ...b }).returning();
  res.status(201).json(row);
});

app.post("/api/channels/:id/pieces", needCurator, async (req, res) => {
  const b = z.object({
    title: z.string().min(1), description: z.string().optional(),
    priceCents: z.number().int().nonnegative().optional(),
    shippingCents: z.number().int().min(0).max(1_000_000).optional(),
    imageUrl: z.union([z.url(), z.string().regex(IMG_PATH)]),
    imageSource: z.string().regex(IMG_PATH).optional(),
    kind: z.enum(["piece", "find"]).optional(),
    sourceName: z.string().trim().max(120).optional(),
    sourceUrl: z.url().optional(),
    // Homes only
    area: z.string().trim().max(80).optional(),
    beds: z.number().int().min(0).max(99).optional(),
    baths: z.string().trim().regex(/^\d{1,2}(\.5)?$/, "Baths as a number, e.g. 2 or 2.5").optional(),
    sqft: z.number().int().min(0).max(1_000_000).optional(),
    listedBy: z.string().trim().max(120).optional(),
    listedBroker: z.string().trim().max(120).optional(),
    listedBrokerUrl: z.url().optional(),
  }).parse(req.body);
  const [ch] = await db.select().from(channels)
    .where(and(eq(channels.id, req.params.id), eq(channels.curatorId, res.locals.user.id)));
  if (!ch) return void res.status(404).json({ error: "Channel not found" });
  const { area, beds, baths, sqft, listedBy, listedBroker, listedBrokerUrl, ...base } = b;
  const home = ch.kind === "homes" ? { area, beds, baths, sqft, listedBy, listedBroker, listedBrokerUrl, shippingCents: 0, kind: "piece" as const } : {};
  // A find isn't sold here: no price, no shipping; collectors inquire through Curators Row.
  const find = base.kind === "find" && ch.kind !== "homes" ? { priceCents: undefined, shippingCents: 0 } : {};
  const approval = isAdminUser(res.locals.user) ? "approved" as const : "pending" as const;
  const [row] = await db.insert(pieces).values({ id: randomUUID(), channelId: ch.id, ...base, ...home, ...find, approval }).returning();
  res.status(201).json(row);
});

// --- Links into finds: read a page's preview and keep a copy of its photo ---
const tooManyReads = limiter(60);
app.post("/api/unfurl", needCurator, async (req, res) => {
  const b = z.object({ url: z.string().trim().min(4).max(2000) }).parse(req.body);
  if (tooManyReads(res.locals.user.id)) return void res.status(429).json({ error: "Too many links at once. Try again in a little while." });
  const raw = /^https?:\/\//i.test(b.url) ? b.url : `https://${b.url}`;
  let pv;
  try { pv = await readPreview(raw); }
  catch (e) { return void res.status(400).json({ error: `Couldn't read that link. ${(e as Error).message} You can still add the find by hand.` }); }
  let imageUrl: string | null = null;
  if (pv.image) {
    try {
      const img = await fetchPublic(pv.image, "image/*", 15_000_000);
      imageUrl = storageReady ? await savePhoto(img.buf) : pv.image;
    } catch { imageUrl = storageReady ? null : pv.image; }
  }
  res.json({ url: pv.url, title: pv.title ?? "", description: pv.description ?? "", siteName: pv.siteName ?? "", imageUrl });
});

// Share from a phone (Android, once Curators Row is added to the home screen): the link opens Studio, ready to add.
app.get("/manifest.webmanifest", (_req, res) => {
  res.type("application/manifest+json").send(JSON.stringify({
    name: "Curators Row", short_name: "Curators Row", start_url: "/me", display: "standalone", background_color: "#f4f1ea", theme_color: "#f4f1ea",
    icons: [{ src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    share_target: { action: "/share", method: "GET", params: { title: "title", text: "text", url: "url" } },
  }));
});
// iPhone can't share to a website, so a three-step Shortcut does it: it shows in the share sheet and opens /share.
app.get("/share/iphone", (_req, res) => {
  const target = `${BASE_URL}/share?url=`;
  res.send(page("Share from iPhone — Curators Row", `
    <header><div><h1>Share from iPhone</h1><p>Set this up once, in about two minutes. After that, Curators Row appears in the share sheet in Safari, Instagram and other apps that share links.</p></div></header>
    <div class="msg"><ol class="steps" style="padding-left:20px;line-height:1.8;max-width:560px">
      <li>Open the <b>Shortcuts</b> app and tap <b>+</b>. Name it <b>Curators Row</b>.</li>
      <li>Tap the <b>ⓘ</b> (Details) and turn on <b>Show in Share Sheet</b>. Set it to receive <b>URLs</b> and <b>Text</b>.</li>
      <li>Add the action <b>URL</b>. Paste this, then tap after <code>url=</code> and insert the <b>Shortcut Input</b> variable:
        <div class="pair" style="display:grid;grid-template-columns:1fr auto;gap:10px;margin:10px 0"><input id="tgt" readonly value="${esc(target)}"><button type="button" class="ghost" onclick="navigator.clipboard.writeText(document.getElementById('tgt').value).then(()=>{this.textContent='Copied'})">Copy</button></div></li>
      <li>Add the action <b>Open URLs</b>. Tap <b>Done</b>.</li>
    </ol>
    <p>To use it: on any page or post, tap <b>Share</b>, then <b>Curators Row</b>. Studio opens with the find filled in. Check the words, pick the photo, and add it. It waits for approval like everything else.</p>
    <p class="sub"><a href="/me">Back to Studio</a></p></div>`));
});

app.get("/share", (req, res) => {
  const q = (k: string) => (typeof req.query[k] === "string" ? (req.query[k] as string) : "");
  // The iPhone Shortcut may pass shared text with words around the link: keep just the link.
  const link = /https?:\/\/\S+/.exec(`${q("url")} ${q("text")}`)?.[0] || "";
  res.redirect(link ? `/me?share=${encodeURIComponent(link)}` : "/me");
});

// --- Photos: upload (curators) and serve (public, cached forever; filenames are random UUIDs) ---
app.post("/api/upload", needCurator, express.raw({ type: ["image/*", "application/octet-stream"], limit: "25mb" }), async (req, res) => {
  if (!storageReady) return void res.status(503).json({ error: "Photo storage isn't set up yet" });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return void res.status(400).json({ error: "No photo received" });
  let originalUrl: string;
  try { originalUrl = await savePhoto(req.body); }
  catch { return void res.status(400).json({ error: "That file isn't a photo we can read. Try a JPG or PNG." }); }
  // The cut-out is the default; the original is kept so the curator can switch back.
  const cutoutUrl = await saveCutout(req.body);
  res.status(201).json({ imageUrl: cutoutUrl ?? originalUrl, cutoutUrl, originalUrl });
});

// Framing: place a stored photo in the 3:4 tile (zoom and position). Returns a new photo; the source is kept.
app.post("/api/frame", needCurator, async (req, res) => {
  const b = z.object({ src: z.string().regex(IMG_PATH), zoom: z.number().min(0.3).max(4), x: z.number().min(-2).max(2), y: z.number().min(-2).max(2) }).parse(req.body);
  try { res.status(201).json({ imageUrl: await reframePhoto(b.src, b.zoom, b.x, b.y) }); }
  catch (e) { res.status(400).json({ error: (e as Error).message }); }
});

app.get("/img/:file", async (req, res) => {
  if (!IMG_FILE.test(req.params.file)) return void res.status(404).end();
  const f = await getPhoto(req.params.file);
  if (!f) return void res.status(404).end();
  res.set({ "Content-Type": f.type, "Cache-Control": "public, max-age=31536000, immutable" });
  if (f.length) res.set("Content-Length", String(f.length));
  f.body.pipe(res);
});

// Small round portrait; the curator's initial when there's no photo yet.
const avatar = (name: string, image: string | null) => image
  ? `<img class="avatar" src="${esc(thumbOf(image))}" alt="${esc(name)}">`
  : `<span class="avatar" aria-hidden="true">${esc((name.trim()[0] ?? "?").toUpperCase())}</span>`;

// --- Public: channel page ---
// Curator page address. The handle comes from the name the first time it is needed and then stays,
// so shared links keep working if the curator later changes their name.
async function curatorPath(userId: string): Promise<string> {
  const [u] = await db.select({ name: user.name, handle: user.handle }).from(user).where(eq(user.id, userId));
  if (!u) return "/";
  if (u.handle) return `/curator/${u.handle}`;
  const base = slugify(u.name) || "curator";
  for (let i = 1; i < 50; i++) {
    const h = i === 1 ? base : `${base}-${i}`;
    const [taken] = await db.select({ id: user.id }).from(user).where(eq(user.handle, h));
    if (taken) continue;
    try { await db.update(user).set({ handle: h }).where(and(eq(user.id, userId), sql`${user.handle} is null`)); } catch { continue; }
    const [now] = await db.select({ handle: user.handle }).from(user).where(eq(user.id, userId));
    if (now?.handle) return `/curator/${now.handle}`;
  }
  return "/";
}

app.get("/curator/:handle", async (req, res) => {
  const [u] = await db.select({ id: user.id, name: user.name, image: user.image, bio: user.bio }).from(user).where(eq(user.handle, req.params.handle));
  const notFound = () => void res.status(404).send(page("Not found", `<div class="msg">No such curator.</div>`));
  if (!u) return notFound();
  const showHomes = await canSeeHomes(req);
  const chs = await db.select().from(channels).where(eq(channels.curatorId, u.id)).orderBy(desc(channels.createdAt));
  const cards: string[] = [];
  for (const c of chs) {
    if (c.kind === "homes" && !showHomes) continue;
    const ps = await db.select().from(pieces).where(and(eq(pieces.channelId, c.id), live)).orderBy(desc(pieces.createdAt));
    if (!ps.length) continue;
    const cover = ps.find((p) => p.status === "available") ?? ps[0];
    cards.push(tile(`/c/${c.slug}`, thumbOf(cover.imageUrl), c.title, `${ps.length} ${c.kind === "homes" ? "home" : "item"}${ps.length === 1 ? "" : "s"}`, "", ""));
  }
  const count = cards.length ? `, ${cards.length} channel${cards.length === 1 ? "" : "s"}` : "";
  res.send(page(`${u.name} — Curators Row`, `
    <header class="bare"><div class="ch-intro"><h1 class="line"><span>${esc(u.name)}</span> <span class="soft">/ Curator${count}</span></h1>
    ${u.bio || u.image ? `<div class="about">${avatar(u.name, u.image)}${u.bio ? `<p>${esc(u.bio)}</p>` : ""}</div>` : ""}
    ${cards.length ? "" : `<p class="soft" style="font-style:italic;font-size:16px;margin:28px 0 0">First pieces coming soon.</p>`}</div></header>
    ${cards.length ? wall(cards.join("")) : ""}`));
});

app.get("/c/:slug", async (req, res) => {
  const [ch] = await db.select().from(channels).where(eq(channels.slug, req.params.slug));
  if (ch?.kind === "homes" && !(await canSeeHomes(req))) return void res.status(404).send(page("Not found", `<div class="msg">No such channel.</div>`));
  if (!ch) return void res.status(404).send(page("Not found", `<div class="msg">No such channel.</div>`));
  const [curator] = await db.select({ name: user.name }).from(user).where(eq(user.id, ch.curatorId));
  const curatorUrl = await curatorPath(ch.curatorId);
  const items = soldLast(await db.select().from(pieces).where(and(eq(pieces.channelId, ch.id), live)).orderBy(desc(pieces.createdAt)));
  const lead = items.find((p) => p.status !== "sold") ?? items[0];
  const cards = items.map((p) => tile(`/p/${p.id}`, thumbOf(p.imageUrl), p.title, tileSub(p, ch.kind === "homes"), p.status, p.title, p.id)).join("");
  const hidden = ch.kind === "homes" && !(await homesOn()) ? `<div class="thanks">Only you can see this. Homes are off for everyone else until you turn them on in Admin.</div>` : "";
  res.send(page(`${ch.title} — Curators Row`, `
    <header class="bare"><div class="ch-intro"><h1 class="line"><span>${esc(ch.title)}</span> <span class="soft">by <a class="by" href="${esc(curatorUrl)}">${esc(curator?.name ?? "")}</a></span> <button type="button" class="fw" data-pop data-follow-ch="${esc(ch.id)}" aria-controls="followPop" aria-expanded="false">Follow</button></h1>
    ${ch.description ? `<p class="ch-desc"><span class="soft">${esc(ch.description)}</span></p>` : ""}</div>
      <div class="pop sheet" id="followPop" role="dialog" aria-modal="true" aria-label="Follow ${esc(ch.title)}" hidden>
        <button type="button" class="x" data-pop aria-controls="followPop">Not now</button>
        <div class="art">${lead ? `<img src="${esc(thumbOf(lead.imageUrl))}" alt="" loading="lazy">` : ""}</div>
        <div class="txt"><p class="k">Follow</p><h2>${esc(ch.title)}</h2><p class="by">by ${esc(curator?.name ?? "")}</p>
        <p class="b when-off">A short email when new pieces arrive in this channel. At most once a day.</p>
        <form class="follow" method="post" action="/follow"><input type="hidden" name="channelId" value="${esc(ch.id)}"><label class="sr" for="followEmail">Your email</label><input id="followEmail" type="email" name="email" placeholder="Your email" autocomplete="email" required><button>Follow</button></form>
        <p class="b when-on">You're following this channel. Every email has an unsubscribe link.</p>
        <p class="fine when-off">Unsubscribe anytime, from any email.</p></div>
      </div></header>
    ${hidden}${wall(cards)}`));
});

// --- Follow by email (no account) ---
app.post("/follow", async (req, res) => {
  const b = z.object({ channelId: z.string(), email: z.email() }).parse(req.body);
  const email = b.email.toLowerCase();
  const [ch] = await db.select().from(channels).where(eq(channels.id, b.channelId));
  if (!ch || (ch.kind === "homes" && !(await canSeeHomes(req)))) return void res.status(404).send(page("Not found", `<div class="msg">No such channel.</div>`));
  await db.insert(followers).values({ id: randomUUID(), email, channelId: ch.id, token: randomBytes(24).toString("hex") }).onConflictDoNothing();
  const [row] = await db.select().from(followers).where(and(eq(followers.email, email), eq(followers.channelId, ch.id)));
  if (row.confirmedAt) return void res.send(page("Following", `<div class="msg">You already follow this channel.</div>${markFollowing(ch.id)}`));
  if (tooManyFollows(req.ip ?? "unknown")) return void res.status(429).send(page("Try later", `<div class="msg">Too many follow requests. Please try again later.</div>`));
  const link = `${BASE_URL}/follow/confirm?token=${row.token}`;
  await sendMail(email, `Confirm: follow ${ch.title}`, emailShell({
    preview: `One click to follow ${ch.title}`, heading: "Confirm your follow", sub: ch.title,
    body: para(`One click to follow <b>${esc(ch.title)}</b>. You'll get a short email when new pieces arrive, at most once a day.`) + button("Yes, follow this channel", link)
      + para(`<span style="font-size:14px;color:#7b775f">Button not working? Paste this into your browser:<br>${esc(link)}</span>`),
    footer: "If you didn't ask to follow this channel, you can ignore this email and nothing will happen.",
  }));
  res.send(page("Check your email", `<div class="msg">Check your email to confirm.</div>`));
});

// GET shows a button; POST confirms. Mail scanners open links, so a GET must not follow anyone.
app.get("/follow/confirm", async (req, res) => {
  const token = String(req.query.token ?? "");
  const [row] = await db.select({ title: channels.title, channelId: channels.id, confirmedAt: followers.confirmedAt }).from(followers)
    .innerJoin(channels, eq(channels.id, followers.channelId)).where(eq(followers.token, token));
  if (!row) return void res.send(page("Following", `<div class="msg">That link isn't valid.</div>`));
  if (row.confirmedAt) return void res.send(page("Following", `<div class="msg">You're following ${esc(row.title)}.</div>${markFollowing(row.channelId)}`));
  res.send(page("Confirm follow", `<div class="msg"><h1>Follow ${esc(row.title)}?</h1><p>A short email when new pieces arrive, at most once a day.</p>
    <form method="post" action="/follow/confirm?token=${esc(token)}" style="margin-top:12px"><button>Yes, follow</button></form></div>`));
});
app.post("/follow/confirm", async (req, res) => {
  const token = String(req.query.token ?? "");
  const [row] = await db.update(followers).set({ confirmedAt: new Date() }).where(eq(followers.token, token)).returning();
  res.send(page("Following", row
    ? `<div class="msg">You're following. We'll email you when new pieces arrive.</div>${markFollowing(row.channelId)}`
    : `<div class="msg">That link isn't valid.</div>`));
});


// --- Channels: edit and delete (owner only). The public link (slug) never changes on edit. ---
app.patch("/api/channels/:id", needCurator, async (req, res) => {
  const b = z.object({ title: z.string().trim().min(1).max(120), description: z.string().trim().max(200).optional() }).parse(req.body);
  const [row] = await db.update(channels).set({ title: b.title, description: b.description || null })
    .where(and(eq(channels.id, req.params.id), eq(channels.curatorId, res.locals.user.id))).returning();
  if (!row) return void res.status(404).json({ error: "Channel not found" });
  res.json(row);
});

app.delete("/api/channels/:id", needCurator, async (req, res) => {
  const [ch] = await db.select().from(channels).where(and(eq(channels.id, req.params.id), eq(channels.curatorId, res.locals.user.id)));
  if (!ch) return void res.status(404).json({ error: "Channel not found" });
  const [sold] = await db.select({ n: sql<number>`count(*)::int` }).from(orders).innerJoin(pieces, eq(pieces.id, orders.pieceId)).where(and(eq(pieces.channelId, ch.id), inArray(orders.status, ["paid", "refunded"])));
  if (sold.n) return void res.status(409).json({ error: "This channel has sold pieces, so it can't be deleted: your order records live here. You can edit it or mark pieces available instead." });
  const [inCheckout] = await db.select({ id: pieces.id }).from(pieces).where(and(eq(pieces.channelId, ch.id), sql`${pieces.reservedUntil} > now()`));
  if (inCheckout) return void res.status(409).json({ error: `A piece in this channel is on hold for an invited buyer. It frees up when the hold ends, or ask ${HOST} to release it.` });
  const imgs = await db.select({ imageUrl: pieces.imageUrl, imageSource: pieces.imageSource, photos: pieces.photos }).from(pieces).where(eq(pieces.channelId, ch.id));
  await db.delete(channels).where(eq(channels.id, ch.id)); // pieces and followers go with it
  for (const i of imgs) { await deletePhoto(i.imageUrl); if (i.imageSource) await deletePhoto(i.imageSource); for (const u of i.photos) await deletePhoto(u); }
  res.json({ deleted: true, pieces: imgs.length });
});

// --- Curator home: API ---
app.get("/api/session", async (req, res) => {
  const u = await getUser(req);
  let toShip = 0;
  if (u) {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.curatorId, u.id), eq(orders.status, "paid"), sql`${orders.shippedAt} is null`));
    toShip = r.n;
  }
  const admin = !!u && ADMINS.includes(u.email.toLowerCase());
  // New inquiries waiting on the admin, on pieces still for sale: the number beside Admin in the menu.
  let toAnswer = 0;
  if (admin) {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(inquiries).innerJoin(pieces, eq(pieces.id, inquiries.pieceId))
      .where(and(eq(inquiries.status, "new"), sql`${pieces.status} <> 'sold'`));
    const [a] = await db.select({ n: sql<number>`count(*)::int` }).from(pieces).where(eq(pieces.approval, "pending"));
    toAnswer = r.n + a.n;
  }
  res.json({ in: !!u, admin, toShip, toAnswer });
});

app.get("/api/me", needCurator, async (_req, res) => {
  const u = res.locals.user;
  // the session object leaves out bio, so read it from the table
  const [row] = await db.select({ bio: user.bio }).from(user).where(eq(user.id, u.id));
  const chs = await db.select().from(channels).where(eq(channels.curatorId, u.id)).orderBy(desc(channels.createdAt));
  const out = [];
  for (const c of chs) {
    const ps = await db.select().from(pieces).where(eq(pieces.channelId, c.id)).orderBy(desc(pieces.createdAt));
    const [fc] = await db.select({ n: sql<number>`count(*)::int` }).from(followers).where(and(eq(followers.channelId, c.id), sql`${followers.confirmedAt} is not null`));
    out.push({ ...c, pieces: ps, followers: fc?.n ?? 0 });
  }
  const payouts = await payoutStatus(u.id);
  res.json({ id: u.id, name: u.name, email: u.email, image: u.image ?? null, bio: row?.bio ?? "", payouts, feePercent: FEE_PERCENT, isAdmin: ADMINS.includes(u.email.toLowerCase()), homesOn: await homesOn(), storageReady, channels: out });
});

app.patch("/api/me", needCurator, async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1).max(80), bio: z.string().trim().max(160).optional() }).parse(req.body);
  const set = { name: b.name, ...(b.bio !== undefined ? { bio: b.bio || null } : {}) };
  await db.update(user).set(set).where(eq(user.id, res.locals.user.id));
  res.json(set);
});

// Profile photo: stored as-is (no background removal), shown small and round on the channel page.
app.post("/api/me/photo", needCurator, express.raw({ type: ["image/*", "application/octet-stream"], limit: "25mb" }), async (req, res) => {
  if (!storageReady) return void res.status(503).json({ error: "Photo storage isn't set up yet" });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return void res.status(400).json({ error: "No photo received" });
  let image: string;
  try { image = await savePhoto(req.body); }
  catch { return void res.status(400).json({ error: "That file isn't a photo we can read. Try a JPG or PNG." }); }
  const [old] = await db.select({ image: user.image }).from(user).where(eq(user.id, res.locals.user.id));
  await db.update(user).set({ image }).where(eq(user.id, res.locals.user.id));
  if (old?.image) await deletePhoto(old.image);
  res.status(201).json({ image });
});

const ownedPiece = async (pieceId: string, curatorId: string) => {
  const [row] = await db.select({ id: pieces.id }).from(pieces)
    .innerJoin(channels, eq(channels.id, pieces.channelId))
    .where(and(eq(pieces.id, pieceId), eq(channels.curatorId, curatorId)));
  return row ?? null;
};

app.patch("/api/pieces/:id", needCurator, async (req, res) => {
  const b = z.object({
    status: z.enum(["available", "sold"]).optional(),
    priceCents: z.number().int().nonnegative().nullable().optional(),
    shippingCents: z.number().int().min(0).max(1_000_000).optional(),
    // Reframed photo: a new image made from this piece's own source photo.
    imageUrl: z.string().regex(IMG_PATH).optional(),
    imageSource: z.string().regex(IMG_PATH).optional(),
    photos: z.array(z.string().regex(IMG_PATH)).max(5).optional(), // extra photos after the cover, in order
  }).parse(req.body);
  if (!(await ownedPiece(req.params.id, res.locals.user.id))) return void res.status(404).json({ error: "Piece not found" });
  let oldPhoto: string | null = null, dropped: string[] = [];
  if (b.photos) {
    const [cur] = await db.select({ photos: pieces.photos }).from(pieces).where(eq(pieces.id, req.params.id));
    dropped = cur.photos.filter((u) => !b.photos!.includes(u));
  }
  if (b.imageUrl || b.imageSource) {
    const [cur] = await db.select({ imageUrl: pieces.imageUrl, imageSource: pieces.imageSource }).from(pieces).where(eq(pieces.id, req.params.id));
    const source = cur.imageSource ?? cur.imageUrl;
    if (!b.imageUrl || b.imageSource !== source) return void res.status(400).json({ error: "That photo doesn't belong to this piece" });
    if (cur.imageUrl !== source && cur.imageUrl !== b.imageUrl) oldPhoto = cur.imageUrl;
  }
  if (!Object.keys(b).length) return void res.status(400).json({ error: "Nothing to change" });
  if (b.status === "available") {
    const [paid] = await db.select({ id: orders.id }).from(orders).where(and(eq(orders.pieceId, req.params.id), eq(orders.status, "paid")));
    if (paid) return void res.status(409).json({ error: "This piece was paid for, so it stays sold. If the sale is cancelled, the refund puts it back on sale." });
  }
  const [row] = await db.update(pieces).set(b).where(eq(pieces.id, req.params.id)).returning();
  if (oldPhoto) await deletePhoto(oldPhoto);
  for (const u of dropped) await deletePhoto(u);
  res.json(row);
});

app.delete("/api/pieces/:id", needCurator, async (req, res) => {
  if (!(await ownedPiece(req.params.id, res.locals.user.id))) return void res.status(404).json({ error: "Piece not found" });
  const [hasOrder] = await db.select({ id: orders.id }).from(orders).where(and(eq(orders.pieceId, req.params.id), inArray(orders.status, ["paid", "refunded"])));
  if (hasOrder) return void res.status(409).json({ error: "This piece has an order, so it can't be deleted: the order record lives here." });
  const [inCheckout] = await db.select({ id: pieces.id }).from(pieces).where(and(eq(pieces.id, req.params.id), sql`${pieces.reservedUntil} > now()`));
  if (inCheckout) return void res.status(409).json({ error: `This piece is on hold for an invited buyer. It frees up when the hold ends, or ask ${HOST} to release it.` });
  const [gone] = await db.delete(pieces).where(eq(pieces.id, req.params.id)).returning({ imageUrl: pieces.imageUrl, imageSource: pieces.imageSource, photos: pieces.photos });
  if (gone) { await deletePhoto(gone.imageUrl); if (gone.imageSource) await deletePhoto(gone.imageSource); for (const u of gone.photos) await deletePhoto(u); }
  res.json({ deleted: true });
});

// --- Curator home: page (rendered client-side from /api/me; all text via textContent) ---
app.get("/me", async (req, res) => {
  const u = await getUser(req);
  if (!u) return void res.redirect(signinUrl(req, "/me"));
  res.send(page("Studio — Curators Row", `
    <header><div><h1>Studio</h1></div></header>
    <div id="payoutsTop"></div>
    <div class="msg"><h1>About you</h1>
      <div class="about me-about"><span id="avatarSlot"></span><label class="photo-pick" id="photoPick" hidden><input type="file" accept="image/*" id="photoInput" class="sr"><span>Change photo</span></label><a href="#" class="photo-pick" id="photoAdjust" hidden>Edit</a><a class="photo-pick" href="${esc(await curatorPath(u.id))}" target="_blank" rel="noopener">View page ↗</a></div>
      <div id="photoEdit" class="photo-edit" hidden></div>
      <form id="nameForm" class="stack"><input id="nameInput" required maxlength="80" placeholder="Your name">
        <textarea id="bioInput" maxlength="160" placeholder="A few lines about you: what you collect, where you're based, what draws you to a piece."></textarea><small id="bioCount"></small><button>Save</button></form><p id="nameOut"></p></div>
    <div id="payouts"></div>
    <div class="msg" style="border-top:1px solid var(--line)"><h1>New channel</h1>
      <form id="chForm" class="stack"><input name="title" placeholder="Channel title, e.g. Walnut &amp; Brass" required>
        <input name="description" placeholder="One line about it (optional)">
        <select name="kind" id="chKind" aria-label="Kind of channel" hidden><option value="pieces">Furnishings and lighting</option><option value="homes">Homes (inquire only)</option></select><button>Create channel</button></form><p id="chOut"></p></div>
    <div id="channels"></div>
    <script>
    ${CLIENT_JS}
    async function api(method, url, body) {
      const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('Error ' + r.status));
      return j;
    }
    let ME = { storageReady: false };

    function priceText(p, home) {
      if (p.kind === 'find') return 'Find' + (p.sourceName ? ' · ' + p.sourceName : '');
      if (p.status === 'sold') return 'Sold';
      if (p.priceCents == null) return home ? 'No price' : 'Not for sale';
      if (home) return money(p.priceCents) + (p.area ? ' · ' + p.area : '');
      return money(p.priceCents) + (p.shippingCents ? ' + ' + money(p.shippingCents) + ' shipping' : ' · free shipping');
    }
    // Framing a piece: drag and zoom the photo inside the 3:4 tile it's shown in. The server makes the
    // new photo from the untouched source, so framing again never loses anything.
    function framer(src, onSave, onCancel) {
      const FW = 240, FH = 320, box = h('div', { class: 'photo-edit' });
      const img = new Image();
      img.onerror = () => box.replaceChildren(h('small', {}, 'This photo couldn’t be loaded.'));
      img.onload = () => {
        const w = img.naturalWidth, hh = img.naturalHeight, base = Math.min(FW / w, FH / hh);
        let z = 1, x = 0, y = 0;
        const frame = h('div', { class: 'crop tile-crop' }); frame.append(img);
        const zoom = h('input', { type: 'range', min: '0.5', max: '3', step: '0.01', value: '1', 'aria-label': 'Zoom' });
        const draw = () => {
          const sc = base * z, lx = (w * sc) / 2 + FW / 2 - 24, ly = (hh * sc) / 2 + FH / 2 - 24;
          x = Math.max(-lx, Math.min(lx, x)); y = Math.max(-ly, Math.min(ly, y));
          img.style.width = w * sc + 'px'; img.style.height = hh * sc + 'px';
          img.style.left = FW / 2 + x - (w * sc) / 2 + 'px'; img.style.top = FH / 2 + y - (hh * sc) / 2 + 'px';
        };
        let drag = null;
        frame.addEventListener('pointerdown', (e) => { drag = { px: e.clientX, py: e.clientY, x, y }; frame.setPointerCapture(e.pointerId); frame.classList.add('on'); });
        frame.addEventListener('pointermove', (e) => { if (!drag) return; x = drag.x + e.clientX - drag.px; y = drag.y + e.clientY - drag.py; draw(); });
        const end = () => { drag = null; frame.classList.remove('on'); };
        frame.addEventListener('pointerup', end); frame.addEventListener('pointercancel', end);
        frame.addEventListener('wheel', (e) => { e.preventDefault(); z = Math.max(0.5, Math.min(3, z * (e.deltaY < 0 ? 1.05 : 0.95))); zoom.value = String(z); draw(); }, { passive: false });
        zoom.addEventListener('input', () => { z = parseFloat(zoom.value); draw(); });
        const msg = h('small', {});
        const save = h('button', { type: 'button', onclick: async () => {
          save.disabled = true; msg.textContent = 'Saving…';
          try {
            const j = await api('POST', '/api/frame', { src, zoom: z, x: x / FW, y: y / FH });
            await onSave(j.imageUrl); msg.textContent = '';
          } catch (err) { msg.textContent = err.message; save.disabled = false; }
        } }, 'Save framing');
        const cancel = h('a', { href: '#', onclick: (e) => { e.preventDefault(); onCancel(); } }, 'Cancel');
        box.replaceChildren(frame, h('div', { class: 'pe-side' },
          h('p', {}, 'Drag to move. Slide to make the piece larger or smaller in its frame.'),
          h('label', { class: 'pe-zoom' }, h('span', {}, 'Size'), zoom),
          h('div', { class: 'pe-act' }, save, cancel), msg));
        draw();
      };
      img.src = src;
      return box;
    }
    const ownPhoto = (u) => String(u || '').startsWith('/img/');

    // Extra photos after the cover (up to 5): add with the same background choice as the cover, reorder, remove.
    function photosPanel(p, reload, close) {
      let list = (p.photos || []).slice();
      const box = h('div', { class: 'photos-panel' }), msg = h('small', {});
      const save = async (next) => {
        msg.textContent = 'Saving…';
        try { await api('PATCH', '/api/pieces/' + p.id, { photos: next }); list = next; p.photos = next; msg.textContent = 'Saved.'; draw(); }
        catch (err) { msg.textContent = err.message; }
      };
      const move = (i, d) => { const n = list.slice(); const [x] = n.splice(i, 1); n.splice(i + d, 0, x); save(n); };
      const adder = () => {
        const keep = h('input', { type: 'checkbox' });
        const keepRow = h('label', { class: 'keep', hidden: '' }, keep, ' Keep the original background');
        const prev = h('img', { class: 'preview', alt: '', hidden: '' }), status = h('small', { class: 'tip' });
        let urls = null;
        const show = () => { prev.src = keep.checked || !urls.cutoutUrl ? urls.originalUrl : urls.cutoutUrl; };
        keep.onchange = show;
        const add = h('button', { type: 'button', hidden: '', onclick: () => save(list.concat(keep.checked || !urls.cutoutUrl ? urls.originalUrl : urls.cutoutUrl)) }, 'Add photo');
        const file = h('input', { type: 'file', accept: 'image/*', onchange: async () => {
          const photo = file.files[0]; if (!photo) return;
          urls = null; add.hidden = true; keepRow.hidden = true; keep.checked = false;
          prev.src = URL.createObjectURL(photo); prev.hidden = false; status.textContent = 'Removing the background…';
          try {
            const up = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': photo.type || 'application/octet-stream' }, body: photo });
            const uj = await up.json().catch(() => ({})); if (!up.ok) throw new Error(uj.error || 'Upload failed');
            urls = uj; show(); keepRow.hidden = !uj.cutoutUrl; add.hidden = false;
            status.textContent = uj.cutoutUrl ? 'Background removed.' : 'This background couldn’t be removed cleanly, so the original photo is used.';
          } catch (err) { status.textContent = err.message; }
        } });
        return h('div', { class: 'stack' }, file, status, prev, keepRow, add);
      };
      const draw = () => {
        box.replaceChildren(
          h('p', { class: 'tip' }, list.length ? 'The cover comes first; these follow in this order.' : 'Add up to 5 more photos: details, the back, a maker’s mark.'),
          h('div', { class: 'ph-list' }, ...list.map((u, i) => h('div', { class: 'ph' },
            h('img', { src: thumb(u), alt: '' }),
            h('div', { class: 'ph-acts' },
              i ? h('a', { href: '#', 'aria-label': 'Move earlier', onclick: (e) => { e.preventDefault(); move(i, -1); } }, '←') : '',
              i < list.length - 1 ? h('a', { href: '#', 'aria-label': 'Move later', onclick: (e) => { e.preventDefault(); move(i, 1); } }, '→') : '',
              h('a', { href: '#', onclick: (e) => { e.preventDefault(); if (confirm('Remove this photo?')) save(list.filter((_, j) => j !== i)); } }, 'Remove'))))),
          list.length < 5 ? adder() : '',
          h('div', { class: 'pe-act' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); close(); reload(); } }, 'Done')), msg);
      };
      draw(); return box;
    }

    function pieceRow(p, reload, home) {
      const wait = p.approval === 'pending' ? ' · Waiting for approval' : p.approval === 'declined' ? ' · Not approved' : '';
      const info = h('div', {}, h('b', {}, p.title), h('small', {}, priceText(p, home) + wait));
      const find = p.kind === 'find';
      const editBox = h('div', {});
      const edit = () => {
        const price = h('input', { type: 'number', min: '0', step: '0.01', placeholder: 'Price $', value: p.priceCents == null ? '' : String(p.priceCents / 100), inputmode: 'decimal' });
        const ship = h('input', { type: 'number', min: '0', step: '0.01', placeholder: 'Shipping $ (0 = free)', value: String((p.shippingCents || 0) / 100), inputmode: 'decimal' });
        const msg = h('small', {});
        editBox.replaceChildren(h('div', { class: 'inline-edit' }, price, home ? null : ship,
          h('button', { onclick: async () => {
            const pr = parseFloat(price.value), sh = parseFloat(ship.value || '0');
            if (isNaN(pr) || isNaN(sh) || pr < 0 || sh < 0) { msg.textContent = home ? 'Enter a price.' : 'Enter a price and a shipping amount.'; return; }
            try { await api('PATCH', '/api/pieces/' + p.id, home ? { priceCents: Math.round(pr * 100) } : { priceCents: Math.round(pr * 100), shippingCents: Math.round(sh * 100) }); reload(); }
            catch (err) { msg.textContent = err.message; } } }, 'Save'),
          h('button', { class: 'ghost', onclick: () => editBox.replaceChildren() }, 'Cancel')), msg);
      };
      return h('div', { class: 'prow' },
        h('img', { src: thumb(p.imageUrl), alt: '' }),
        info,
        h('div', { class: 'acts' },
          find ? '' : h('button', { class: 'ghost', onclick: edit }, home ? 'Price' : 'Price & shipping'),
          ownPhoto(p.imageUrl) ? h('button', { class: 'ghost', onclick: () => {
            const source = p.imageSource || p.imageUrl;
            editBox.replaceChildren(framer(source, async (url) => { await api('PATCH', '/api/pieces/' + p.id, { imageUrl: url, imageSource: source }); reload(); }, () => editBox.replaceChildren()));
          } }, 'Framing') : '',
          ME.storageReady ? h('button', { class: 'ghost', onclick: () => editBox.replaceChildren(photosPanel(p, reload, () => editBox.replaceChildren())) },
            'Photos' + (p.photos && p.photos.length ? ' (' + (p.photos.length + 1) + ')' : '')) : '',
          p.approval === 'approved' ? h('a', { href: '/p/' + p.id + '/sheet', target: '_blank' }, 'Tear sheet') : h('a', { href: '/p/' + p.id, target: '_blank' }, 'Preview'),
          find ? '' : h('button', { class: 'ghost', onclick: async () => { try { await api('PATCH', '/api/pieces/' + p.id, { status: p.status === 'sold' ? 'available' : 'sold' }); reload(); } catch (err) { alert(err.message); } } }, p.status === 'sold' ? 'Mark available' : 'Mark sold'),
          h('button', { class: 'ghost', onclick: async () => { if (!confirm('Delete "' + p.title + '"?')) return; try { await api('DELETE', '/api/pieces/' + p.id); reload(); } catch (err) { alert(err.message); } } }, 'Delete')),
        h('div', { class: 'edit-slot' }, editBox));
    }

    function addPieceForm(ch, reload) {
      const home = ch.kind === 'homes';
      const out = h('p', {});
      const preview = h('img', { class: 'preview', alt: '', hidden: '' });
      const status = h('small', { class: 'tip' });
      const keep = h('input', { type: 'checkbox' });
      const keepRow = h('label', { class: 'keep', hidden: '' }, keep, ' Keep the original background');
      // Optional framing of the chosen photo; cleared whenever the photo or background choice changes.
      let framed = null;
      const frameSlot = h('div', {});
      const chosen = () => (home || keep.checked || !urls.cutoutUrl ? urls.originalUrl : urls.cutoutUrl);
      const frameLink = h('a', { href: '#', class: 'photo-pick', hidden: '', onclick: (e) => {
        e.preventDefault(); if (!urls) return;
        const src = chosen();
        frameSlot.replaceChildren(framer(src, (url) => { framed = { url, src }; preview.src = url; frameSlot.replaceChildren(); }, () => frameSlot.replaceChildren()));
      } }, 'Adjust framing');
      // The photo uploads as soon as it's picked, so the curator sees the cut-out before saving.
      let upload = null, urls = null;
      const show = () => { if (!urls) return; framed = null; frameSlot.replaceChildren(); preview.src = chosen(); preview.hidden = false; frameLink.hidden = false; };
      keep.onchange = show;
      const file = h('input', { name: 'photo', type: 'file', accept: 'image/*', required: '', onchange: () => {
        const photo = file.files[0]; urls = null; keep.checked = false; keepRow.hidden = true; framed = null; frameLink.hidden = true; frameSlot.replaceChildren();
        if (!photo) { upload = null; preview.hidden = true; status.textContent = ''; return; }
        preview.src = URL.createObjectURL(photo); preview.hidden = false;
        status.textContent = home ? 'Uploading…' : 'Removing the background…';
        const mine = upload = (async () => {
          const up = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': photo.type || 'application/octet-stream' }, body: photo });
          const uj = await up.json().catch(() => ({})); if (!up.ok) throw new Error(uj.error || 'Upload failed');
          return uj;
        })();
        mine.then((uj) => {
          if (upload !== mine) return;
          if (home) { urls = { originalUrl: uj.originalUrl }; show(); status.textContent = 'Photo ready.'; return; }
          urls = uj; show(); keepRow.hidden = !uj.cutoutUrl;
          status.textContent = uj.cutoutUrl ? 'Background removed.' : 'This background couldn’t be removed cleanly, so the original photo is used.';
        }, (err) => { if (upload === mine) status.textContent = err.message; });
      } });
      // Piece: offered here. Find: something seen elsewhere, credited to where it's from; collectors ask through Curators Row.
      const kindSel = h('select', { name: 'kind', 'aria-label': 'Piece or find' }, h('option', { value: 'piece' }, 'A piece I’m offering'), h('option', { value: 'find' }, 'A find from elsewhere'));
      const srcName = h('input', { name: 'sourceName', maxlength: '120', placeholder: 'Source (optional), e.g. Private collection' });
      const srcUrl = h('input', { name: 'sourceUrl', type: 'url', placeholder: 'Source link (optional, https://…)', hidden: '' });
      const priceIn = h('input', { name: 'price', type: 'number', min: '0', step: '0.01', placeholder: home ? 'Price in dollars' : 'Price in dollars (optional)', inputmode: 'decimal' });
      const shipIn = h('input', { name: 'shipping', type: 'number', min: '0', step: '0.01', placeholder: 'Shipping in dollars (0 or blank = free)', inputmode: 'decimal' });
      kindSel.onchange = () => {
        const fnd = kindSel.value === 'find';
        srcName.placeholder = fnd ? 'Where it’s from: a shop, maker, gallery or account' : 'Source (optional), e.g. Private collection';
        if (fnd) srcName.setAttribute('required', ''); else srcName.removeAttribute('required');
        srcUrl.hidden = !fnd; priceIn.hidden = fnd; shipIn.hidden = fnd;
        f.querySelectorAll('[data-piece]').forEach((el) => { el.style.display = fnd ? 'none' : ''; });
        f.querySelector(':scope > button:not(.ghost)').textContent = fnd ? 'Add find' : 'Add piece';
      };
      // Paste (or share) a link: the page's title, photo and site fill the form as a find, ready to edit.
      const linkIn = h('input', { type: 'url', placeholder: 'Paste a link to a find (a shop, a post, a page)', 'aria-label': 'Link to a find' });
      const linkMsg = h('small', { class: 'tip' });
      const readLink = async () => {
        const v = linkIn.value.trim(); if (!v) return;
        linkMsg.textContent = 'Reading the link…'; linkBtn.disabled = true;
        try {
          const j = await api('POST', '/api/unfurl', { url: v });
          kindSel.value = 'find'; kindSel.onchange();
          const set = (n, val) => { const el = f.querySelector('[name="' + n + '"]'); if (el && val && !el.value) el.value = val; };
          set('title', j.title); set('sourceName', j.siteName); set('description', j.description);
          srcUrl.value = j.url;
          if (j.imageUrl && ME.storageReady) {
            urls = { originalUrl: j.imageUrl, cutoutUrl: null }; upload = Promise.resolve(urls);
            file.removeAttribute('required'); keepRow.hidden = true; show(); status.textContent = 'Photo from the link. Choose another to replace it.';
          } else if (j.imageUrl) set('imageUrl', j.imageUrl);
          linkMsg.textContent = j.imageUrl ? 'Filled in from the link. Check the words before adding.' : 'Filled in from the link, but it had no photo. Add one below.';
        } catch (err) { linkMsg.textContent = err.message; }
        linkBtn.disabled = false;
      };
      const linkBtn = h('button', { type: 'button', class: 'ghost', onclick: readLink }, 'Read link');
      linkIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); readLink(); } });
      const f = h('form', { class: 'stack', onsubmit: async (e) => {
        e.preventDefault(); const d = new FormData(f); const btn = f.querySelector(':scope > button:not(.ghost)'); btn.disabled = true;
        const price = parseFloat(d.get('price')); const ship = parseFloat(d.get('shipping'));
        try {
          let imageUrl = d.get('imageUrl');
          if (ME.storageReady) {
            if (!upload) throw new Error('Choose a photo');
            out.textContent = 'Finishing the photo…';
            const uj = await upload;
            imageUrl = home || keep.checked || !uj.cutoutUrl ? uj.originalUrl : uj.cutoutUrl;
          }
          const imageSource = framed && framed.src === imageUrl ? imageUrl : undefined;
          if (imageSource) imageUrl = framed.url;
          out.textContent = 'Saving…';
          const num = (k) => { const n = parseInt(String(d.get(k) || '').replace(/[^0-9]/g, ''), 10); return isNaN(n) ? undefined : n; };
          const txt = (k) => String(d.get(k) || '').trim() || undefined;
          const isFind = !home && d.get('kind') === 'find';
          await api('POST', '/api/channels/' + ch.id + '/pieces', { title: d.get('title'), imageUrl, imageSource,
            ...(home ? {} : { kind: isFind ? 'find' : 'piece', sourceName: txt('sourceName'), sourceUrl: txt('sourceUrl') }),
            description: d.get('description') || undefined, priceCents: isNaN(price) ? undefined : Math.round(price * 100),
            ...(home ? { area: txt('area'), beds: num('beds'), baths: txt('baths'), sqft: num('sqft'), listedBy: txt('listedBy'), listedBroker: txt('listedBroker'), listedBrokerUrl: txt('listedBrokerUrl') }
              : { shippingCents: isNaN(ship) ? 0 : Math.round(ship * 100) }) });
          if (!ME.isAdmin) alert('Added. It goes public once Curators Row approves it.');
          reload();
        } catch (err) { out.textContent = err.message; btn.disabled = false; }
      } },
        home ? null : h('div', { class: 'pair', style: 'grid-template-columns:1fr auto' }, linkIn, linkBtn),
        home ? null : linkMsg,
        home ? null : h('small', { class: 'tip' }, h('a', { href: '/share/iphone' }, 'Share to Curators Row from your iPhone')),
        home ? null : kindSel,
        h('input', { name: 'title', placeholder: 'Title', required: '' }),
        ME.storageReady ? file : h('input', { name: 'imageUrl', type: 'url', placeholder: 'Photo link (https://…)', required: '' }),
        ME.storageReady ? status : null,
        ME.storageReady ? preview : null,
        ME.storageReady ? keepRow : null,
        ME.storageReady ? frameLink : null,
        ME.storageReady ? frameSlot : null,
        home ? null : srcName, home ? null : srcUrl,
        priceIn, home ? null : shipIn,
        home ? null : h('small', { class: 'tip', 'data-piece': '' }, 'Not sure what to charge? Get a quote first: Lugg at lugg.com, or email hello@curatorsrow.com for The Art of Moving or JV Chandelier Services. The buyer pays you this amount; you pay the shipper.'),
        ...(home ? [
          h('input', { name: 'area', placeholder: 'Area, e.g. Preston Hollow, Dallas', maxlength: '80' }),
          h('div', { class: 'pair', style: 'grid-template-columns:1fr 1fr 1fr' },
            h('input', { name: 'beds', type: 'number', min: '0', placeholder: 'Beds', inputmode: 'numeric' }),
            h('input', { name: 'baths', placeholder: 'Baths, e.g. 2.5', inputmode: 'decimal' }),
            h('input', { name: 'sqft', placeholder: 'Sq ft', inputmode: 'numeric' })),
          h('input', { name: 'listedBy', placeholder: 'Listing agent', maxlength: '120' }),
          h('input', { name: 'listedBroker', placeholder: 'Their brokerage', maxlength: '120' }),
          h('input', { name: 'listedBrokerUrl', type: 'url', placeholder: 'Brokerage link (https://…)' }),
        ] : []),
        h(home ? 'textarea' : 'input', { name: 'description', placeholder: home ? 'About the home (optional)' : 'Details (optional)' }),
        h('button', {}, home ? 'Add home' : 'Add piece'), out);
      const box = h('details', {}, h('summary', {}, home ? '+ Add a home' : '+ Add a piece or find'), f);
      box.share = (link) => { box.open = true; linkIn.value = link; readLink(); box.scrollIntoView({ behavior: 'smooth' }); };
      return box;
    }

    function chanHead(ch) {
      const box = h('div', { class: 'chead' });
      const show = () => {
        box.replaceChildren(
          h('div', {}, h('h1', { class: 'line' }, h('span', {}, ch.title), ' ', h('span', { class: 'soft' }, 'by ' + ME.name), ch.description ? h('span', { class: 'soft' }, ' / ' + ch.description) : null),
            ch.kind === 'homes' ? h('small', {}, ME.homesOn ? 'Homes · public, inquire only' : 'Homes · hidden until you turn on homes in Admin') : null),
          h('div', { class: 'acts' },
            h('a', { href: '/c/' + ch.slug, target: '_blank' }, 'View ↗'),
            h('button', { class: 'ghost', onclick: edit }, 'Edit'),
            h('button', { class: 'ghost', onclick: remove }, 'Delete')));
      };
      const edit = () => {
        const out = h('p', {});
        const t = h('input', { value: ch.title, required: '', maxlength: '120', placeholder: 'Channel title' });
        const d = h('input', { value: ch.description || '', maxlength: '200', placeholder: 'One line about it (optional)' });
        box.replaceChildren(h('form', { class: 'stack', onsubmit: async (e) => {
          e.preventDefault();
          try { await api('PATCH', '/api/channels/' + ch.id, { title: t.value, description: d.value }); render(); }
          catch (err) { out.textContent = err.message; }
        } }, t, d, h('div', { class: 'acts' }, h('button', {}, 'Save'), h('button', { type: 'button', class: 'ghost', onclick: show }, 'Cancel')), out));
      };
      const remove = async () => {
        const n = ch.pieces.length, f = ch.followers;
        const nl = String.fromCharCode(10);
        const msg = 'Delete "' + ch.title + '"?' + nl + nl + 'This permanently removes ' + n + ' piece' + (n === 1 ? '' : 's') + ' and its photos' + (f ? ', and its ' + f + ' follower' + (f === 1 ? '' : 's') + ' will stop getting updates' : '') + '. This cannot be undone.';
        if (!confirm(msg)) return;
        try { await api('DELETE', '/api/channels/' + ch.id); render(); } catch (err) { alert(err.message); }
      };
      show(); return box;
    }

    function renderPayouts(me) {
      // Until payouts are ready, the setup step sits at the top: pieces can't be bought before it's done.
      const box = document.getElementById('payouts'); box.replaceChildren();
      const top = document.getElementById('payoutsTop'); top.replaceChildren();
      const pay = me.payouts || {};
      if (!pay.enabled) return;
      const keep = 100 - me.feePercent;
      if (pay.ready) {
        box.append(h('div', { class: 'msg', style: 'padding-top:0' }, h('small', {}, 'Payouts connected. Buyers invited to purchase your pieces can pay, and you keep ' + keep + '% of each sale. Shipping is yours to send.')));
        return;
      }
      top.append(h('div', { class: 'msg', style: 'border-bottom:1px solid var(--line)' },
        h('h1', {}, pay.connected ? 'Finish your payout setup' : 'Get paid for your pieces'),
        h('p', {}, 'Connect your bank through Stripe, about five minutes. Invited buyers can pay for your pieces once this is done. You keep ' + keep + '% of each sale and it goes straight to you.'),
        h('form', { action: '/connect/start', method: 'get', style: 'margin-top:12px' }, h('button', {}, pay.connected ? 'Finish setup' : 'Set up payouts'))));
    }

    function showAvatar(me) {
      const slot = document.getElementById('avatarSlot');
      slot.replaceChildren(me.image ? h('img', { class: 'avatar', src: thumb(me.image), alt: '' })
        : h('span', { class: 'avatar', 'aria-hidden': 'true' }, (me.name || '?').trim().charAt(0).toUpperCase()));
      // One control: "Add a photo" until there is one, then "Edit", which opens the editor (with a way to choose another photo).
      const ready = me.storageReady;
      document.getElementById('photoPick').hidden = !ready || !!me.image;
      document.getElementById('photoAdjust').hidden = !ready || !me.image;
    }
    async function uploadPhoto(photo) {
      const out = document.getElementById('nameOut'); out.textContent = 'Saving your photo…';
      try {
        const r = await fetch('/api/me/photo', { method: 'POST', headers: { 'Content-Type': photo.type || 'application/octet-stream' }, body: photo });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Upload failed');
        ME.image = j.image; showAvatar(ME); out.textContent = 'Photo saved.';
        return true;
      } catch (err) { out.textContent = err.message; return false; }
    }
    // Position the photo in its circle: drag to move, slide to zoom. Zooming out leaves room around the head,
    // filled with the site's mat colour. The result is saved as a new square photo.
    function editPhoto(src, fallback) {
      const box = document.getElementById('photoEdit'), V = 220;
      const img = new Image();
      img.onerror = () => { box.hidden = true; if (fallback) uploadPhoto(fallback); };
      img.onload = () => {
        const w = img.naturalWidth, hh = img.naturalHeight, base = Math.max(V / w, V / hh);
        let z = 1, x = 0, y = 0;
        const frame = h('div', { class: 'crop' }); frame.append(img);
        const zoom = h('input', { type: 'range', min: '0.5', max: '3', step: '0.01', value: '1', 'aria-label': 'Zoom' });
        const draw = () => {
          const sc = base * z, lim = (n) => (n * sc) / 2 + V / 2 - 24;
          x = Math.max(-lim(w), Math.min(lim(w), x)); y = Math.max(-lim(hh), Math.min(lim(hh), y));
          img.style.width = w * sc + 'px'; img.style.height = hh * sc + 'px';
          img.style.left = V / 2 + x - (w * sc) / 2 + 'px'; img.style.top = V / 2 + y - (hh * sc) / 2 + 'px';
        };
        let drag = null;
        frame.addEventListener('pointerdown', (e) => { drag = { px: e.clientX, py: e.clientY, x, y }; frame.setPointerCapture(e.pointerId); frame.classList.add('on'); });
        frame.addEventListener('pointermove', (e) => { if (!drag) return; x = drag.x + e.clientX - drag.px; y = drag.y + e.clientY - drag.py; draw(); });
        const end = () => { drag = null; frame.classList.remove('on'); };
        frame.addEventListener('pointerup', end); frame.addEventListener('pointercancel', end);
        frame.addEventListener('wheel', (e) => { e.preventDefault(); z = Math.max(0.5, Math.min(3, z * (e.deltaY < 0 ? 1.05 : 0.95))); zoom.value = String(z); draw(); }, { passive: false });
        zoom.addEventListener('input', () => { z = parseFloat(zoom.value); draw(); });
        const save = h('button', { type: 'button', onclick: async () => {
          save.disabled = true;
          const S = 800, k = S / V, sc = base * z, c = document.createElement('canvas'); c.width = c.height = S;
          const g = c.getContext('2d'); g.fillStyle = '#e9e4d8'; g.fillRect(0, 0, S, S);
          g.drawImage(img, (V / 2 + x - (w * sc) / 2) * k, (V / 2 + y - (hh * sc) / 2) * k, w * sc * k, hh * sc * k);
          const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
          if (blob && await uploadPhoto(blob)) box.hidden = true; else save.disabled = false;
        } }, 'Save photo');
        const cancel = h('a', { href: '#', onclick: (e) => { e.preventDefault(); box.hidden = true; } }, 'Cancel');
        box.replaceChildren(frame, h('div', { class: 'pe-side' },
          h('p', {}, 'Drag to move. Slide left for more room around you.'),
          h('label', { class: 'pe-zoom' }, h('span', {}, 'Zoom'), zoom),
          h('div', { class: 'pe-act' }, save, h('a', { href: '#', onclick: (e) => { e.preventDefault(); document.getElementById('photoInput').click(); } }, 'Choose another photo'), cancel)));
        box.hidden = false; draw();
      };
      img.src = src;
    }
    document.getElementById('photoInput').addEventListener('change', (e) => {
      const photo = e.target.files[0]; if (!photo) return;
      editPhoto(URL.createObjectURL(photo), photo);
      e.target.value = '';
    });
    document.getElementById('photoAdjust').addEventListener('click', (e) => { e.preventDefault(); if (ME.image) editPhoto(ME.image); });

    const bioCount = () => { const v = document.getElementById('bioInput').value.length; document.getElementById('bioCount').textContent = v + ' / 160'; };
    document.getElementById('bioInput').addEventListener('input', bioCount);

    async function render() {
      const me = await api('GET', '/api/me'); ME = me;
      document.getElementById('nameInput').value = me.name;
      document.getElementById('bioInput').value = me.bio || ''; bioCount();
      showAvatar(me);
      renderPayouts(me);
      document.getElementById('chKind').hidden = !me.isAdmin;
      const root = document.getElementById('channels'); root.replaceChildren();
      if (!me.channels.length) root.append(h('div', { class: 'msg' }, h('small', {}, 'No channels yet. Create your first one above.')));
      const shared = new URLSearchParams(location.search).get('share');
      let shareTo = null;
      for (const ch of me.channels) {
        const form = addPieceForm(ch, render);
        if (shared && !shareTo && ch.kind !== 'homes') shareTo = form;
        root.append(h('section', { class: 'chan' },
          chanHead(ch),
          form,
          ...ch.pieces.map((p) => pieceRow(p, render, ch.kind === 'homes')),
          ch.pieces.length ? null : h('small', { class: 'empty' }, 'Nothing in this channel yet.')));
      }
      if (shareTo) { history.replaceState(null, '', '/me'); shareTo.share(shared); }
    }

    document.getElementById('nameForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const out = document.getElementById('nameOut'); const btn = e.target.querySelector('button');
      try { await api('PATCH', '/api/me', { name: document.getElementById('nameInput').value, bio: document.getElementById('bioInput').value }); out.textContent = ''; btn.textContent = 'Saved'; setTimeout(() => { btn.textContent = 'Save'; }, 2000); }
      catch (err) { out.textContent = err.message; }
    });
    document.getElementById('chForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const d = new FormData(e.target); const out = document.getElementById('chOut');
      try { await api('POST', '/api/channels', { title: d.get('title'), description: d.get('description') || undefined, kind: d.get('kind') || undefined }); e.target.reset(); out.textContent = ''; render(); }
      catch (err) { out.textContent = err.message; }
    });
    render();
    </script>`));
});

// --- Piece detail (public) + "ask about this piece" ---
const absUrl = (u: string) => (u.startsWith("/") ? BASE_URL + u : u);

const loadPiece = async (id: string) => {
  const [row] = await db.select({
    id: pieces.id, title: pieces.title, description: pieces.description, priceCents: pieces.priceCents,
    imageUrl: pieces.imageUrl, photos: pieces.photos, status: pieces.status, shippingCents: pieces.shippingCents, reservedUntil: pieces.reservedUntil,
    pieceKind: pieces.kind, sourceName: pieces.sourceName, sourceUrl: pieces.sourceUrl, approval: pieces.approval,
    payReady: payoutAccounts.chargesEnabled,
    channelId: channels.id, channelTitle: channels.title, channelSlug: channels.slug, kind: channels.kind,
    area: pieces.area, beds: pieces.beds, baths: pieces.baths, sqft: pieces.sqft,
    listedBy: pieces.listedBy, listedBroker: pieces.listedBroker, listedBrokerUrl: pieces.listedBrokerUrl,
    curatorName: user.name, curatorEmail: user.email, curatorId: user.id,
  }).from(pieces).innerJoin(channels, eq(channels.id, pieces.channelId)).innerJoin(user, eq(user.id, channels.curatorId)).leftJoin(payoutAccounts, eq(payoutAccounts.curatorId, channels.curatorId)).where(eq(pieces.id, id));
  return row ?? null;
};

// One photo: as before. Several: stacked down the left on desktop; on phones one at a time with thumbnails.
const figure = (cover: string, extra: string[], title: string) => {
  if (!extra.length) return `<div class="figure"><img src="${esc(cover)}" alt="${esc(title)}"></div>`;
  const all = [cover, ...extra];
  const shots = all.map((u, i) => `<img src="${esc(u)}" alt="${esc(title)}${i ? ` (photo ${i + 1})` : ""}"${i ? ' loading="lazy"' : ""}${i ? "" : ' class="on"'}>`).join("");
  const thumbs = all.map((u, i) => `<button type="button" data-shot="${i}" aria-label="Photo ${i + 1}"${i ? "" : ' class="on"'}><img src="${esc(thumbOf(u))}" alt=""></button>`).join("");
  return `<div class="figure stack"><div class="shots">${shots}</div><div class="thumbs">${thumbs}</div></div>`
    + `<script>document.querySelector('.thumbs').addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;var i=+b.dataset.shot;document.querySelectorAll('.shots img,.thumbs button').forEach(function(el){el.classList.remove('on')});document.querySelectorAll('.shots img')[i].classList.add('on');b.classList.add('on')});addEventListener('load',function(){if(getComputedStyle(document.querySelector('.thumbs')).display!='none')document.querySelectorAll('.shots img').forEach(function(m){m.loading='eager'})})</script>`;
};

app.get("/p/:id", async (req, res) => {
  const p = await loadPiece(req.params.id);
  if (!p || (p.kind === "homes" && !(await canSeeHomes(req)))) return void res.status(404).send(page("Not found", `<div class="msg">No such piece.</div>`));
  // Waiting for approval (or declined): only its curator and the admins can open it.
  let preview = "";
  if (p.approval !== "approved") {
    const viewer = await getUser(req);
    if (!viewer || (viewer.id !== p.curatorId && !isAdminUser(viewer))) return void res.status(404).send(page("Not found", `<div class="msg">No such piece.</div>`));
    preview = `<div class="thanks">${p.approval === "pending" ? "Waiting for approval. Only you and Curators Row can see this until it's approved." : "Not approved. Only you and Curators Row can see this."}</div>`;
  }
  const isHome = p.kind === "homes", isFind = p.pieceKind === "find";
  const others = soldLast(await db.select().from(pieces).where(and(eq(pieces.channelId, p.channelId), live)).orderBy(desc(pieces.createdAt)));
  const more = others.filter((o) => o.id !== p.id).slice(0, 4).map((o) =>
    tile(`/p/${o.id}`, thumbOf(o.imageUrl), o.title, tileSub(o, isHome), o.status, o.title, o.id)).join("");
  const source = p.sourceName ? (p.sourceUrl ? `<a href="${esc(p.sourceUrl)}" target="_blank" rel="noopener">${esc(p.sourceName)}</a>` : esc(p.sourceName)) : "";
  const held = !!p.reservedUntil && new Date(p.reservedUntil) > new Date();
  const sold = p.status === "sold";
  const listed = p.listedBy || p.listedBroker
    ? [esc(p.listedBy ?? ""), p.listedBroker ? (p.listedBrokerUrl ? `<a href="${esc(p.listedBrokerUrl)}" target="_blank" rel="noopener">${esc(p.listedBroker)}</a>` : esc(p.listedBroker)) : ""].filter(Boolean).join(", ")
    : "";
  const specs = (isHome ? [
    ["Price", sold ? "Sold" : p.priceCents != null ? esc(money(p.priceCents)) : ""],
    ["Area", esc(p.area ?? "")],
    ["Home", esc(homeLine(p))],
    ["Listed by", listed],
    ["Curator", esc(p.curatorName)],
  ] : isFind ? [
    ["Found at", source],
    ["Curator", `<a href="${esc(await curatorPath(p.curatorId))}">${esc(p.curatorName)}</a>`],
    ["Channel", `<a href="/c/${esc(p.channelSlug)}">${esc(p.channelTitle)}</a>`],
  ] : [
    ["Price", sold ? "Sold" : p.priceCents != null ? esc(money(p.priceCents)) : "Not for sale"],
    ["Source", source],
    ["Shipping", sold || p.priceCents == null ? "" : p.shippingCents ? esc(money(p.shippingCents)) : "Free"],
    ["Curator", `<a href="${esc(await curatorPath(p.curatorId))}">${esc(p.curatorName)}</a>`],
    ["Channel", `<a href="/c/${esc(p.channelSlug)}">${esc(p.channelTitle)}</a>`],
  ]).filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  // Every piece is offered by invitation, so the icons always stand alone: no Buy now beside them.
  const icons = `${heartBtn(p.id, p.title, "")}<a class="sheet" href="/p/${esc(p.id)}/sheet" target="_blank" rel="noopener">Tear sheet</a>`;
  const buy = (held && !sold && !isHome ? `<p class="held">This piece is on hold for a buyer. You can still inquire, and you'll hear if it becomes available.</p>` : "")
    + `<div class="buy-row icons-only">${icons}</div>`;
  const ask = isHome ? (sold
    ? `<div class="ask"><h2>This home has sold</h2><p>Follow <a href="/c/${esc(p.channelSlug)}">${esc(p.channelTitle)}</a> to hear when new homes are added.</p></div>`
    : `<div class="ask"><h2>Inquire about this home</h2>
        <form id="ask" class="stack" data-home="1"><input name="name" placeholder="Your name" aria-label="Your name" required maxlength="120" autocomplete="name">
          <input type="email" name="email" placeholder="Your email" aria-label="Your email" required autocomplete="email">
          <input type="tel" name="phone" placeholder="Your phone" aria-label="Your phone" required maxlength="40" autocomplete="tel">
          <select name="agent" aria-label="Are you already working with an agent?" required><option value="" disabled selected>Are you already working with an agent?</option><option value="no">No, not yet</option><option value="yes">Yes, I have an agent</option></select>
          <textarea name="message" aria-label="Message" placeholder="Hi ${esc(p.curatorName.split(" ")[0])}, I'd like to know more about this home…" required maxlength="2000"></textarea>
          <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
          <button>Send inquiry</button></form><p id="askOut"></p>
        <p class="fine">${esc(p.curatorName)}, a licensed agent with ${esc(BROKERAGE)} (Texas license #${LICENSE}), reads every inquiry and introduces you to the listing agent.</p></div>`)
    : isFind
    ? `<div class="ask"><h2>Ask about this find</h2><p>${esc(p.curatorName)} found this and thought it belonged here. Send a note and ${esc(HOST)} will tell you more or put you in touch.</p>
        <form id="ask" class="stack"><input name="name" placeholder="Your name" aria-label="Your name" required maxlength="120" autocomplete="name">
          <input type="email" name="email" placeholder="Your email" aria-label="Your email" required autocomplete="email">
          <input type="tel" name="phone" placeholder="Your phone (optional)" aria-label="Your phone (optional)" maxlength="40" autocomplete="tel">
          <textarea name="message" aria-label="Message" placeholder="Hi ${esc(HOST)}, I'd love to know more about the ${esc(p.title)}…" required maxlength="2000"></textarea>
          <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
          <button>Send</button></form><p id="askOut"></p>
        <p class="fine">${esc(HOST)} reads each note and replies personally, usually within a day.</p></div>`
    : sold
    ? `<div class="ask"><h2>This piece has sold</h2><p>Follow <a href="/c/${esc(p.channelSlug)}">${esc(p.channelTitle)}</a> to hear when ${esc(p.curatorName)} adds new pieces.</p></div>`
    : `<div class="ask"><h2>Inquire about this piece</h2>${p.priceCents == null ? `<p>This piece is part of ${esc(p.curatorName)}'s collection and isn't for sale. If it speaks to you, you're still welcome to send a note.</p>` : ""}
        <form id="ask" class="stack"><input name="name" placeholder="Your name" aria-label="Your name" required maxlength="120" autocomplete="name">
          <input type="email" name="email" placeholder="Your email" aria-label="Your email" required autocomplete="email">
          <input type="tel" name="phone" placeholder="Your phone (optional)" aria-label="Your phone (optional)" maxlength="40" autocomplete="tel">
          <textarea name="message" aria-label="Message" placeholder="Hi ${esc(HOST)}, I'm interested in the ${esc(p.title)}…" required maxlength="2000"></textarea>
          <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
          <button>Send inquiry</button></form><p id="askOut"></p>
        <p class="fine">Every piece is offered by invitation. ${esc(HOST)} reads each inquiry and replies personally, usually within a day.</p></div>`;
  const hiddenNote = isHome && !(await homesOn()) ? `<div class="thanks">Only you can see this. Homes are off for everyone else until you turn them on in Admin.</div>` : "";
  const paid = req.query.paid === "1" ? `<div class="thanks">Thank you. Your payment is in and a receipt is on its way to your email. ${esc(p.curatorName)} will ship this to you.</div>` : "";
  const og = `<meta property="og:title" content="${esc(p.title)} · ${esc(p.channelTitle)}"><meta property="og:description" content="${esc(p.priceCents != null ? money(p.priceCents) + " · " : "")}by ${esc(p.curatorName)} on Curators Row"><meta property="og:image" content="${esc(absUrl(p.imageUrl))}"><meta property="og:type" content="website">`;
  res.send(page(`${p.title} — ${p.channelTitle}`, `
    <div class="split">
      ${figure(p.imageUrl, p.photos, p.title)}
      <div class="info">${preview}${paid}${hiddenNote}
        <p class="crumb"><a href="/">Channels</a> / <a href="/c/${esc(p.channelSlug)}">${esc(p.channelTitle)}</a></p>
        <h1 class="display">${esc(p.title)}</h1>
        <dl class="specs">${specs}</dl>
        ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ""}
        ${buy}
        ${ask}
      </div>
    </div>
    ${more ? `<h2 class="wall-head">More from ${esc(p.channelTitle)}</h2>${wall(more)}` : `<div style="height:64px"></div>`}
    <script>
    const CURATOR = ${JSON.stringify(p.curatorName).replace(/</g, "\\u003c")}, HOST = ${JSON.stringify(HOST).replace(/</g, "\\u003c")}, PIECE = ${JSON.stringify(p.id)};
    const f = document.getElementById('ask');
    if (f) f.addEventListener('submit', async (e) => {
      e.preventDefault(); const out = document.getElementById('askOut'); const btn = f.querySelector('button'); btn.disabled = true; out.textContent = 'Sending…';
      const d = Object.fromEntries(new FormData(f));
      try {
        const r = await fetch('/api/pieces/' + PIECE + '/inquiry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Could not send');
        const home = f.dataset.home; f.replaceChildren(); out.textContent = home ? 'Sent. ' + CURATOR + ' will be in touch soon.' : 'Sent. ' + HOST + ' will reply to you personally.';
      } catch (err) { out.textContent = err.message; btn.disabled = false; }
    });
    </script>`, "", og));
});

// --- Tear sheet: one printable page per piece, for a curator to hand or send to a client. ---
app.get("/p/:id/sheet", async (req, res) => {
  const p = await loadPiece(req.params.id);
  if (p?.kind === "homes" && !(await canSeeHomes(req))) return void res.status(404).send(page("Not found", `<div class="msg">No such piece.</div>`));
  if (!p || p.approval !== "approved") return void res.status(404).send(page("Not found", `<div class="msg">No such piece.</div>`));
  const link = `${BASE_URL}/p/${p.id}`;
  const home = p.kind === "homes";
  const specs = [
    ...(p.pieceKind === "find" ? [["Found at", p.sourceName ?? ""]] : [["Price", p.status === "sold" ? "Sold" : p.priceCents != null ? money(p.priceCents) : home ? "Price on request" : "Not for sale"], ["Source", p.sourceName ?? ""]]),
    ...(home ? [["Area", p.area ?? ""], ["Home", homeLine(p)], ["Listed by", [p.listedBy, p.listedBroker].filter(Boolean).join(", ")]] : []),
    ["Shipping", home || p.status === "sold" || p.priceCents == null ? "" : p.shippingCents ? money(p.shippingCents) : "Free"],
    ["Curator", p.curatorName],
    ["Channel", p.channelTitle],
  ].filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("");
  const date = new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
  const qr = await QRCode.toString(link, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#2b2a1e", light: "#0000" } });
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(p.title)} — Tear sheet</title><style>
@page{size:letter;margin:0.5in}
:root{--bg:#f4f1ea;--mat:#e9e4d8;--ink:#2b2a1e;--muted:#7b775f;--line:#bdb5a3;--olive:#5b6535;--olive-d:#454d28;--sans:"Helvetica Neue",Helvetica,Arial,system-ui,sans-serif}
*{box-sizing:border-box}body{margin:0;background:#dcd9c4;color:var(--ink);font:16px/1.6 Georgia,'Iowan Old Style',Palatino,serif;-webkit-font-smoothing:antialiased;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar{display:flex;justify-content:space-between;align-items:center;max-width:8.5in;margin:0 auto;padding:18px 0;font:14px var(--sans)}.bar{gap:16px}.bar a{color:var(--olive-d);text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.bar a:hover{text-decoration:underline}.bar button{flex:none}
.bar button{width:34px;height:34px;padding:0;display:grid;place-items:center;border:0;border-radius:0;background:var(--ink);color:#f7f5ea;cursor:pointer;transition:background .15s,transform .1s}.bar button:hover{background:#3d3c2e}.bar button:active{transform:scale(.97)}.bar button svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linejoin:round}
@supports(corner-shape:squircle){.bar button{border-radius:0}}@media(pointer:coarse){.bar button{width:40px;height:40px}}
.sheet{width:8.5in;min-height:11in;margin:0 auto 40px;background:var(--bg);padding:0.6in;display:flex;flex-direction:column;box-shadow:0 10px 30px rgba(43,42,30,.15)}
.head{display:flex;justify-content:space-between;align-items:baseline;padding-bottom:14px;border-bottom:1px solid var(--line);font:14px var(--sans)}
.mark{letter-spacing:.16em;text-transform:uppercase;color:var(--olive-d)}.head span:last-child{color:var(--muted)}
.fig{background:var(--mat);margin:28px 0 0;height:5.4in;display:flex;align-items:center;justify-content:center;padding:0.45in}
.fig img{max-width:100%;max-height:100%;object-fit:contain;display:block}
h1{font:700 20px/1.2 var(--sans);text-transform:uppercase;letter-spacing:.03em;margin:28px 0 0}
.body{display:grid;grid-template-columns:1fr 1fr;gap:0.4in;margin-top:18px}
.specs{margin:0;font:14px var(--sans)}.specs div{display:flex;justify-content:space-between;gap:16px;padding:9px 0;border-bottom:1px solid var(--line)}.specs div:first-child{border-top:1px solid var(--line)}.specs dt{font-weight:700}.specs dd{margin:0;text-align:right}
.desc{margin:0;white-space:pre-line;font-size:14px;line-height:1.6}
.foot{margin-top:auto;padding-top:14px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:flex-end;gap:16px;font:14px var(--sans);color:var(--muted)}.qr{display:flex}.qr svg{width:0.6in;height:0.6in;display:block;flex:none}
@media screen and (max-width:9in){.sheet{width:auto;min-height:0;margin:0 12px 24px;padding:24px}.bar{padding:14px 12px}.fig{height:auto;aspect-ratio:1}.body{grid-template-columns:1fr}}
@media print{body{background:none}.bar{display:none}.sheet{width:auto;min-height:10in;margin:0;padding:0.1in;box-shadow:none}}
</style></head><body>
<div class="bar"><a href="/p/${esc(p.id)}" aria-label="Back to ${esc(p.title)}">← ${esc(p.title)}</a><button type="button" onclick="print()" aria-label="Print or save as PDF" title="Print or save as PDF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 9V3h10v6"/><path d="M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><path d="M7 14h10v7H7z"/></svg></button></div>
<div class="sheet">
  <div class="head"><span class="mark">Curators Row</span><span>${esc(date)}</span></div>
  <div class="fig"><img src="${esc(p.imageUrl)}" alt="${esc(p.title)}"></div>
  <h1>${esc(p.title)}</h1>
  <div class="body"><dl class="specs">${specs}</dl>${p.description ? `<p class="desc">${esc(p.description)}</p>` : "<div></div>"}</div>
  <div class="foot"><span>${esc(p.curatorName)} · ${esc(p.channelTitle)}</span><span class="qr">${qr}</span></div>
</div></body></html>`);
});

app.post("/api/pieces/:id/inquiry", async (req, res) => {
  const b = z.object({
    email: z.email(), message: z.string().trim().min(2).max(2000), website: z.string().optional(),
    name: z.string().trim().min(1).max(120).optional(), phone: z.string().trim().max(40).transform((v) => v || undefined).refine((v) => !v || v.length >= 7, "Please check the phone number, or leave it blank.").optional(), agent: z.enum(["yes", "no"]).optional(),
  }).parse(req.body);
  if (b.website) return void res.json({ sent: true }); // hidden field filled in: a bot. Pretend it worked.
  if (tooManyAsks(req.ip ?? "unknown")) return void res.status(429).json({ error: "Too many messages. Please try again later." });
  const p = await loadPiece(req.params.id);
  if (!p || p.approval !== "approved" || (p.kind === "homes" && !(await canSeeHomes(req)))) return void res.status(404).json({ error: "Piece not found" });
  if (p.kind === "homes") {
    // Home inquiries come to the admins, laid out in the order of the brokerage's referral form.
    if (!b.name || !b.phone || !b.agent) return void res.status(400).json({ error: "Please add your name, phone and whether you have an agent." });
    const link = `${BASE_URL}/p/${p.id}`;
    const row = (k: string, v: string) => `<tr><td style="padding:6px 16px 6px 0;color:#7b775f;font-size:14px;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:6px 0;font-size:16px">${v}</td></tr>`;
    const table = `<table role="presentation" style="border-collapse:collapse;margin:0 0 18px">`
      + row("Name", esc(b.name)) + row("Phone", esc(b.phone)) + row("Email", esc(b.email))
      + row("Working with an agent", b.agent === "yes" ? "<b>Yes</b> (check before placing a referral)" : "No")
      + row("Home", `${esc(p.title)}${p.area ? `, ${esc(p.area)}` : ""}${p.priceCents != null ? ` · ${esc(money(p.priceCents))}` : ""}`)
      + row("Listed by", esc([p.listedBy, p.listedBroker].filter(Boolean).join(", ") || "Not set")) + `</table>`;
    const html = emailShell({
      preview: `${b.name} asked about ${p.title}`, heading: "A home inquiry", sub: p.title,
      body: table
        + `<div style="margin:0 0 18px;padding:2px 0 2px 14px;border-left:3px solid #bdb5a3;white-space:pre-wrap;font-size:16px;line-height:1.6">${esc(b.message)}</div>`
        + para("Reply to this email to answer them directly. When you're ready, place the referral with your brokerage.")
        + button("Place referral", REFERRAL_FORM)
        + para(`<a href="${esc(link)}" style="color:#454d28">View the home</a>`),
      footer: `Sent from the Inquire about this home form on Curators Row. Referrals go through ${BROKERAGE}`,
    });
    for (const to of ADMINS) await sendMail(to, `Home inquiry: ${p.title}`, html, { replyTo: b.email });
    return void res.json({ sent: true });
  }
  // Pieces: every inquiry comes to the admins, who invite the buyer to purchase from Admin.
  if (p.status === "sold") return void res.status(409).json({ error: "This piece has sold." });
  if (!b.name) return void res.status(400).json({ error: "Please add your name." });
  await db.insert(inquiries).values({ id: randomUUID(), pieceId: p.id, name: b.name, email: b.email, phone: b.phone || null, message: b.message });
  const row = (k: string, v: string) => `<tr><td style="padding:6px 16px 6px 0;color:#7b775f;font-size:14px;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:6px 0;font-size:16px">${v}</td></tr>`;
  const html = emailShell({
    preview: `${b.name} asked about ${p.title}`, heading: "An inquiry", sub: p.title,
    body: `<table role="presentation" style="border-collapse:collapse;margin:0 0 18px">`
      + row("Name", esc(b.name)) + row("Email", esc(b.email)) + (b.phone ? row("Phone", esc(b.phone)) : "")
      + row(p.pieceKind === "find" ? "Find" : "Piece", `${esc(p.title)}${p.priceCents != null ? ` · ${esc(money(p.priceCents))}` : ""}${p.sourceName ? ` · ${esc(p.sourceName)}` : ""}`) + row("Curator", esc(p.curatorName)) + `</table>`
      + `<div style="margin:0 0 18px;padding:2px 0 2px 14px;border-left:3px solid #bdb5a3;white-space:pre-wrap;font-size:16px;line-height:1.6">${esc(b.message)}</div>`
      + para("Reply to this email to answer them. When you're ready, send the invitation to purchase from Admin.")
      + button("Open inquiries", `${BASE_URL}/admin#inquiries`),
    footer: "Sent from the Inquire about this piece form on Curators Row.",
  });
  try { for (const to of ADMINS) await sendMail(to, `Inquiry: ${p.title}`, html, { replyTo: b.email }); }
  catch (e) { console.error("[inquiries] admin email failed:", (e as Error).message); } // saved either way; it shows in Admin
  res.json({ sent: true });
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
app.post("/api/admin/homes", needAdmin, async (req, res) => {
  const b = z.object({ on: z.boolean() }).parse(req.body);
  const value = b.on ? "on" : "off";
  await db.insert(settings).values({ key: "homes", value }).onConflictDoUpdate({ target: settings.key, set: { value } });
  res.json({ homes: value });
});
// --- Approvals: everything a curator adds waits here until an admin approves it ---
app.get("/api/admin/approvals", needAdmin, async (_req, res) => {
  const rows = await db.select({
    id: pieces.id, title: pieces.title, description: pieces.description, kind: pieces.kind, imageUrl: pieces.imageUrl,
    priceCents: pieces.priceCents, sourceName: pieces.sourceName, sourceUrl: pieces.sourceUrl, createdAt: pieces.createdAt,
    channelTitle: channels.title, channelSlug: channels.slug, curator: user.name,
  }).from(pieces).innerJoin(channels, eq(channels.id, pieces.channelId)).innerJoin(user, eq(user.id, channels.curatorId))
    .where(eq(pieces.approval, "pending")).orderBy(pieces.createdAt);
  res.json({ items: rows.map((r) => ({ ...r, imageUrl: thumbOf(r.imageUrl) })) });
});
app.post("/api/admin/pieces/:id/approval", needAdmin, async (req, res) => {
  const b = z.object({ approval: z.enum(["approved", "declined"]) }).parse(req.body);
  // Approving counts as new for followers: the next digest includes it.
  const [row] = await db.update(pieces).set({ approval: b.approval, notifiedAt: null, ...(b.approval === "approved" ? { createdAt: new Date() } : {}) })
    .where(eq(pieces.id, req.params.id)).returning({ id: pieces.id, approval: pieces.approval });
  if (!row) return void res.status(404).json({ error: "Not found" });
  res.json(row);
});

app.post("/api/admin/digest", needAdmin, async (_req, res) => res.json(await runDigest()));
app.get("/api/admin/sample", needAdmin, async (_req, res) => res.json(await sampleStatus()));
app.post("/api/admin/sample", needAdmin, async (_req, res) => res.json(await addSample()));
app.delete("/api/admin/sample", needAdmin, async (_req, res) => res.json(await removeSample()));
// Test orders: only while Stripe is on a sandbox key. Orders are financial records, so live mode never allows this.
app.get("/api/admin/test-orders", needAdmin, async (_req, res) => {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(orders);
  res.json({ testMode: stripeTestMode, orders: r?.n ?? 0 });
});
app.delete("/api/admin/test-orders", needAdmin, async (_req, res) => {
  if (!stripeTestMode) return res.status(403).json({ error: "Orders can only be cleared while Stripe is using sandbox keys." });
  const out = await db.transaction(async (tx) => {
    const ids = await tx.selectDistinct({ id: orders.pieceId }).from(orders);
    const pieceIds = ids.map((x) => x.id);
    let relisted = 0;
    if (pieceIds.length) {
      const back = await tx.update(pieces).set({ status: "available", reservedUntil: null }).where(and(inArray(pieces.id, pieceIds), eq(pieces.status, "sold"))).returning({ id: pieces.id });
      relisted = back.length;
      await tx.update(pieces).set({ reservedUntil: null }).where(inArray(pieces.id, pieceIds));
    }
    const gone = await tx.delete(orders).returning({ id: orders.id });
    return { orders: gone.length, relisted };
  });
  res.json(out);
});

// Health: DB reachable and migrated? Safe to expose (no data).
// App icon (black marble, brass line, cream C) — from Christopher's own photo.
for (const [url, file] of [["/apple-touch-icon.png", "apple-touch-icon.png"], ["/apple-touch-icon-precomposed.png", "apple-touch-icon.png"], ["/favicon.ico", "favicon-32.png"], ["/favicon-32.png", "favicon-32.png"]]) {
  app.get(url, (_req, res) => { res.type("png").set("Cache-Control", "public, max-age=604800").sendFile(file, { root: "assets" }); });
}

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
  out.stripe = { key: stripeReady, webhookSecret: webhookReady, feePercent: FEE_PERCENT };
  res.status(out.db && out.migrated ? 200 : 503).json(out);
});

// --- Policy pages (linked in the footer) ---
app.get("/standard", (_req, res) => void res.send(page("The standard — Curators Row", standardPage())));
app.get("/fine-print", async (_req, res) => void res.send(page("The fine print — Curators Row", finePrintPage((await homesOn()) ? { brokerage: BROKERAGE, license: LICENSE } : undefined))));
for (const id of ["terms", "privacy", "refunds"]) app.get(`/${id}`, (_req, res) => res.redirect(301, `/fine-print#${id}`));

// --- Sign-in + admin pages (HTML) ---
const safeNext = (n: unknown) => (typeof n === "string" && /^\/[^/\\]/.test(n) ? n : "/me");

// A failed sign-in link lands on the page it was for with ?error=…; carry that to the sign-in page so it can say so.
const signinUrl = (req: express.Request, next: string) =>
  `/signin?next=${encodeURIComponent(next)}${typeof req.query.error === "string" ? `&error=${encodeURIComponent(req.query.error)}` : ""}`;

// The emailed link opens this page, and only the tap on its button uses the
// one-time token. Email link-checkers that open links ahead of the reader
// would otherwise use it up, and the real tap would then fail.
app.get("/signin/open", async (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  if (!/^[A-Za-z0-9_-]{8,200}$/.test(token)) return void res.redirect("/signin?error=INVALID_TOKEN");
  const form = (label: string) => `<form method="get" action="/api/auth/magic-link/verify"><input type="hidden" name="token" value="${esc(token)}"><input type="hidden" name="callbackURL" value="${esc(safeNext(req.query.next))}"><button>${label}</button></form>`;
  // First sign-in from an invite gets the welcome; everyone after that, the short page.
  if (req.query.welcome === "1") {
    // Find who the invite is for, to greet them and show the note written for them. The token is not used up here.
    let who: { name: string; note: string | null } | undefined;
    try {
      const [v] = await db.select({ value: verification.value }).from(verification).where(eq(verification.identifier, `magic-link:${token}`));
      const email = v ? (JSON.parse(v.value) as { email?: string }).email : undefined;
      if (email) [who] = await db.select({ name: user.name, note: user.inviteNote }).from(user).where(eq(user.email, email.toLowerCase()));
    } catch { /* fall back to the general welcome */ }
    return void res.set("X-Robots-Tag", "noindex").send(page("Welcome — Curators Row", welcomePage(form("Accept and step in"), who && { first: who.name.split(" ")[0], note: who.note, from: HOST }, await welcomeCopy())));
  }
  res.set("X-Robots-Tag", "noindex").send(page("Sign in — Curators Row", `
    <header><div><h1>Welcome back</h1><p>Tap below to finish signing in on this device.</p></div></header>
    <div class="msg">${form("Open Curators Row")}</div>`));
});

// Preview of the invite welcome, with no token, so it can be seen without a new invite.
app.get("/welcome", async (req, res) => {
  // An admin can preview a given curator's welcome, with their note, by ?u=<id>.
  let who: { first: string; note: string | null; from: string } | undefined;
  const id = typeof req.query.u === "string" ? req.query.u : "";
  if (id) {
    if (isAdminUser(await getUser(req).catch(() => null))) {
      const [r] = await db.select({ name: user.name, note: user.inviteNote }).from(user).where(eq(user.id, id));
      if (r) who = { first: r.name.split(" ")[0], note: r.note, from: HOST };
    }
  }
  res.set("X-Robots-Tag", "noindex").send(page("Welcome — Curators Row", welcomePage(`<a href="/signin"><button type="button">Accept and step in</button></a>`, who, await welcomeCopy())));
});

app.get("/signin", (req, res) => {
  const next = safeNext(req.query.next);
  const failed = typeof req.query.error === "string"
    ? `<p style="color:var(--ink);margin:0 0 12px">That sign-in link has expired or was already used. Enter your email for a fresh one.</p>` : "";
  res.send(page("Sign in — Curators Row", `
    <header><div><h1>Sign in</h1><p>Invite only. Enter the email you were invited with and we'll send a link. No password.</p></div></header>
    <div class="msg">${failed}<form id="f" class="follow"><input type="email" name="email" placeholder="your email" required autofocus><button>Send link</button></form><p id="out"></p></div>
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

// Curators used to be its own page; it is now a section of Admin.
app.get("/admin/curators", (_req, res) => res.redirect(301, "/admin#curators"));

app.get("/admin", async (req, res) => {
  const u = await getUser(req);
  if (!u) return void res.redirect(signinUrl(req, req.path));
  if (!ADMINS.includes(u.email.toLowerCase()))
    return void res.status(403).send(page("Not allowed", `<div class="msg">This account isn't an admin.</div>`));

  const rows = await db.select({
    id: user.id, name: user.name, email: user.email, createdAt: user.createdAt, note: user.inviteNote,
    lastSeen: sql<Date | null>`max(${session.createdAt})`,
    channels: sql<number>`(select count(*)::int from ${channels} where ${channels.curatorId} = ${user.id})`,
  }).from(user).leftJoin(session, eq(session.userId, user.id)).where(sql`${user.email} not like ${"%@" + SAMPLE_DOMAIN}`).groupBy(user.id).orderBy(desc(user.createdAt));

  const real = sql`${user.email} not like ${"%@" + SAMPLE_DOMAIN}`;
  const [tot] = await db.select({
    curators: sql<number>`(select count(*)::int from ${user} where ${real})`,
    channels: sql<number>`(select count(*)::int from ${channels} c join ${user} u on u.id = c.curator_id where u.email not like ${"%@" + SAMPLE_DOMAIN})`,
    pieces: sql<number>`(select count(*)::int from ${pieces} p join ${channels} c on c.id = p.channel_id join ${user} u on u.id = c.curator_id where u.email not like ${"%@" + SAMPLE_DOMAIN})`,
    followers: sql<number>`(select count(*)::int from ${followers} f join ${channels} c on c.id = f.channel_id join ${user} u on u.id = c.curator_id where f.confirmed_at is not null and u.email not like ${"%@" + SAMPLE_DOMAIN})`,
  }).from(sql`(select 1) as one`);
  const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const curSub = `${pl(tot.curators, "curator")} · ${pl(tot.channels, "channel")} · ${pl(tot.pieces, "piece")} · ${pl(tot.followers, "follower")}`;

  const chRows = await db.select({
    id: channels.id, slug: channels.slug, title: channels.title, curatorId: channels.curatorId,
    n: sql<number>`(select count(*)::int from pieces pp where pp.channel_id = channels.id)`,
    cover: sql<string | null>`(select pp.image_url from pieces pp where pp.channel_id = channels.id order by pp.created_at desc limit 1)`,
  }).from(channels).orderBy(desc(channels.createdAt));

  // Dates in the shop's time zone, in words: today, yesterday, 3 days ago, Dec 2.
  const tz = process.env.DIGEST_TZ ?? "America/Chicago";
  const dayOf = (d: Date) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d));
  const fmt = (d: Date | null) => {
    if (!d) return "—";
    const days = Math.round((dayOf(new Date()) - dayOf(new Date(d))) / 864e5);
    if (days <= 0) return "today";
    if (days === 1) return "yesterday";
    if (days < 7) return `${days} days ago`;
    const sameYear = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric" });
    return new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric", ...(sameYear.format(d) === sameYear.format(new Date()) ? {} : { year: "numeric" }) }).format(new Date(d));
  };
  // Your own row is pinned first in the Curators section; everyone else follows, newest first.
  const ordered = [...rows.filter((r) => r.id === u.id), ...rows.filter((r) => r.id !== u.id)];
  const list = ordered.map((r) => {
    const mine = chRows.filter((c) => c.curatorId === r.id);
    const tiles = mine.map((c) => `<a class="mini" href="/c/${esc(c.slug)}">${c.cover ? `<img src="${esc(thumbOf(c.cover))}" alt="" loading="lazy">` : `<i></i>`}<b>${esc(c.title)}</b><span>${c.n} piece${c.n === 1 ? "" : "s"}</span></a>`).join("");
    return `<div class="cur"><div class="cur-head"><div><h2>${esc(r.name)}</h2><small>${r.id === u.id ? "You · " : ""}${esc(r.email)} · ${r.lastSeen ? `last in ${fmt(r.lastSeen)}` : "invite not opened yet"}</small></div>
      ${r.id === u.id ? "" : `<button class="resend ghost" data-name="${esc(r.name)}" data-email="${esc(r.email)}">${r.lastSeen ? "Resend link" : "Resend invite"}</button>`}</div>
      ${tiles ? `<div class="minis">${tiles}</div>` : `<small>No channels yet.</small>`}</div>`;
  }).join("");

  const callJs = `
    async function call(method, url, body) {
      const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      return { ok: r.ok, j: await r.json().catch(() => ({})) };
    }`;

  const wc = await welcomeCopy();
  const hOn = await homesOn();
  const curatorsHtml = `
    <div class="msg" id="curators" style="border-top:1px solid var(--line)"><h2>Curators</h2><p class="sub">${curSub}</p>
      <form id="inv" class="stack"><input name="name" placeholder="Name" required><input type="tel" name="phone" placeholder="Mobile (to text the invite)"><input type="email" name="email" placeholder="Email (how they sign in)" required><textarea name="note" maxlength="1000" placeholder="A personal note: why you chose them (shown on their welcome page)"></textarea><div class="pair"><button>Invite</button><button type="button" id="welBtn" class="ghost" aria-controls="welBox" aria-expanded="false">Edit note</button></div></form>
      <p id="out"></p></div>
    <div class="msg wel-edit" id="welBox" style="border-top:1px solid var(--line)" hidden>
      <form id="welForm" class="stack">${(Object.keys(WELCOME_DEFAULT) as (keyof WelcomeCopy)[]).map((k) => `<label><small>${({ title: "Title", intro: "Opening", why: "Why you (when there's no personal note)", standard: "The standard (above the five questions)", how: "How it works" } as const)[k]}</small>${k === "title" ? `<input name="title" value="${esc(wc.title)}">` : `<textarea name="${k}" rows="${k === "how" ? 7 : 4}">${esc(wc[k])}</textarea>`}</label>`).join("")}
      <small>Leave a blank line between paragraphs. Empty a box to go back to the original words.</small>
      <div class="pair"><button>Save</button><a class="photo-pick" href="/welcome" target="_blank" rel="noopener">Preview ↗</a></div><small id="welOut"></small></form></div>
    <div class="curs" id="curs">${list || `<div class="cur"><small>No curators yet.</small></div>`}</div>
    <script>
    const out = document.getElementById('out');
    async function invite(name, email, note) {
      out.textContent = 'Sending…';
      const { ok, j } = await call('POST', '/api/invites', { name, email, note: note || undefined });
      out.textContent = ok ? 'Invite sent to ' + j.invited : (j.error || 'Failed');
      return ok;
    }
    // Invite: with a mobile number, make the link and open Messages with the note written and the number filled in
    // (it sends from your own phone; the link works for 7 days). Without one, email the sign-in link.
    document.getElementById('inv').addEventListener('submit', async (e) => {
      e.preventDefault(); const form = e.target;
      const f = new FormData(form);
      const name = String(f.get('name')).trim(), phone = String(f.get('phone')).replace(/[^0-9+]/g, '');
      if (!phone) { if (await invite(name, f.get('email'), f.get('note'))) setTimeout(() => location.reload(), 900); return; }
      out.textContent = 'Making the link…';
      const { ok, j } = await call('POST', '/api/invites', { name, email: f.get('email'), via: 'text', note: f.get('note') || undefined });
      if (!ok || !j.link) { out.textContent = j.error || 'Failed'; return; }
      const first = name.split(/\\s+/)[0];
      const note = 'Hi ' + first + ", it's Christopher. I'd love to have you curating on Curators Row. Here's your invite. Tap it on your phone and you're in, no password: " + j.link + ' (It works for 7 days.) One small thing: add hello@curatorsrow.com to your contacts, so the email telling you a piece has sold reaches your inbox.';
      const sep = /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? '&' : '?';
      location.href = 'sms:' + phone + sep + 'body=' + encodeURIComponent(note);
      out.textContent = 'Messages should open with the invite ready. Send it from there.';
    });
    document.getElementById('welBtn').addEventListener('click', (e) => { const box = document.getElementById('welBox'); box.hidden = !box.hidden; e.target.setAttribute('aria-expanded', String(!box.hidden)); if (!box.hidden) box.scrollIntoView({ behavior: 'smooth' }); });
    document.getElementById('welForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const o = document.getElementById('welOut'); const btn = e.target.querySelector('button'); o.textContent = ''; btn.textContent = 'Saving…';
      const { ok, j } = await call('POST', '/api/welcome', Object.fromEntries(new FormData(e.target)));
      btn.textContent = ok ? 'Saved' : 'Save'; if (!ok) o.textContent = j.error || 'Failed';
      if (ok) setTimeout(() => { btn.textContent = 'Save'; }, 2000);
    });
    document.querySelectorAll('.resend').forEach((b) => b.addEventListener('click', () => invite(b.dataset.name, b.dataset.email)));
    </script>`;

  res.send(page("Admin — Curators Row", `
    <header><div><h1>Admin</h1><p>Approvals and inquiries waiting on you, and the curators you've invited.</p></div></header>
    <div class="msg" id="approvals"><h2>Approvals</h2><p class="sub">Pieces and finds curators have added. Nothing is public until you approve it.</p><div id="aps"></div></div>
    <div class="msg" id="inquiries" style="border-top:1px solid var(--line)"><h2>Inquiries</h2><p class="sub">Send an invitation and the piece is held for that buyer for 48 hours, at its listed price.</p><div id="iqs"></div></div>
    ${curatorsHtml}
    <div class="msg" id="homes" style="border-top:1px solid var(--line)"><h2>Homes</h2><p class="sub">${hOn ? "Homes are public, inquire only." : "Homes are hidden from everyone but you."}</p>
      <button id="homesBtn" class="ghost" data-on="${hOn}">${hOn ? "Turn homes off" : "Turn homes on"}</button></div>
    <script>
    document.getElementById('homesBtn').addEventListener('click', async (e) => {
      const b = e.target; b.disabled = true;
      const { ok } = await call('POST', '/api/admin/homes', { on: b.dataset.on !== 'true' });
      if (ok) location.reload(); else { b.disabled = false; b.textContent = 'Failed, try again'; }
    });
    </script>
    <script>
    ${CLIENT_JS}
    ${callJs}

    const when = (d) => new Date(d).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(' AM', ' am').replace(' PM', ' pm');
    async function loadInquiries() {
      const root = document.getElementById('iqs'); const { j } = await call('GET', '/api/admin/inquiries');
      root.replaceChildren();
      const list = (j.inquiries || []).filter((q) => q.status !== 'declined');
      if (!list.length) { root.append(h('small', {}, 'No inquiries yet. When someone inquires about a piece, it shows up here.')); return; }
      const isLive = (q) => q.status === 'invited' && q.heldUntil && new Date(q.heldUntil) > new Date();
      const waiting = (q) => (q.status === 'new' || (q.status === 'invited' && !isLive(q))) && q.pieceStatus !== 'sold';
      const holder = {}, line = {};
      for (const q of list) if (isLive(q)) holder[q.pieceId] = q;
      for (const q of [...list].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))) if (waiting(q)) (line[q.pieceId] = line[q.pieceId] || []).push(q.id);
      const nth = (n) => n + (n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
      for (const q of list) {
        const act = h('div', { class: 'a' }), msg = h('div', { class: 'iq-msg' });
        const live = isLive(q), held = holder[q.pieceId], queue = line[q.pieceId] || [];
        const pos = waiting(q) && (held || queue.length > 1) ? queue.indexOf(q.id) + 1 : 0;
        const place = pos ? h(held ? 'span' : 'p', { class: 'st line' }, pos === 1 ? 'Next in line' : nth(pos) + ' in line') : '';
        const invite = (label, cls) => h('button', { class: cls || '', onclick: async (e) => {
          e.target.disabled = true; msg.textContent = 'Sending…';
          const { ok, j: r } = await call('POST', '/api/admin/inquiries/' + q.id + '/invite');
          if (ok) { loadInquiries(); if (!r.mailed) alert('The email did not send. Copy the link from the list and send it yourself.'); }
          else { msg.textContent = r.error || 'Failed'; e.target.disabled = false; }
        } }, label);
        const decline = h('a', { href: '#', onclick: (e) => {
          e.preventDefault();
          const note = h('input', { type: 'checkbox' }); note.checked = true;
          const first = q.name.split(/\\s+/)[0];
          const go = h('button', { class: 'ghost', onclick: async () => {
            go.disabled = true;
            const { ok, j: r } = await call('POST', '/api/admin/inquiries/' + q.id + '/decline', { note: note.checked });
            if (!ok) { go.disabled = false; msg.append(h('p', {}, r.error || 'Failed')); return; }
            if (r.mailFailed) alert('Declined, but the note to ' + first + ' did not send. You may want to email them yourself.');
            loadInquiries();
          } }, 'Decline');
          msg.replaceChildren(h('div', { class: 'iq-dec' },
            h('label', {}, note, ' Send ' + first + ' a short note that it isn’t available'),
            go, h('a', { href: '#', onclick: (ev) => { ev.preventDefault(); msg.replaceChildren(); } }, 'Cancel')),
            live ? h('p', {}, 'The hold on the piece is released.') : '');
        } }, 'Decline');
        const copy = h('a', { href: '#', onclick: (e) => { e.preventDefault(); navigator.clipboard.writeText(q.link).then(() => { msg.textContent = 'Link copied.'; }); } }, 'Copy link');
        if (q.status === 'paid') act.append(h('p', { class: 'st paid' }, q.paidCents != null ? 'Paid · ' + money(q.paidCents - q.feeCents) + ' to the curator, ' + money(q.feeCents) + ' to you' : 'Paid'));
        else if (q.pieceStatus === 'sold') act.append(h('p', { class: 'st' }, 'Sold to another buyer'), decline);
        else if (live) act.append(h('p', { class: 'st' }, 'Invited · held until ' + when(q.heldUntil)), copy, decline);
        else if (held) act.append(h('p', { class: 'st wait' }, place, ' · held for ' + held.name + ' until ' + when(held.heldUntil)), decline);
        else if (q.status === 'invited') act.append(place || h('p', { class: 'st' }, 'Invitation ended'), invite('Send again', 'ghost'), decline);
        else act.append(place, invite('Send invitation'), decline);
        root.append(h('div', { class: 'iq' },
          h('a', { href: '/p/' + q.pieceId }, h('img', { src: q.imageUrl, alt: '' })),
          h('div', {},
            h('p', { class: 't' }, q.title, h('span', {}, ' · ' + (q.priceCents != null ? money(q.priceCents) : 'No price') + ' · ' + q.curator)),
            h('p', {}, [q.name, q.email, q.phone].filter(Boolean).join(' · ') + ' · ' + day(q.createdAt)),
            h('p', { class: 'm' }, '“' + q.message + '”')),
          act, msg));
      }
    }
    loadInquiries();

    async function loadApprovals() {
      const root = document.getElementById('aps'); const { j } = await call('GET', '/api/admin/approvals');
      root.replaceChildren();
      const items = j.items || [];
      if (!items.length) { root.append(h('small', {}, 'Nothing waiting. When a curator adds a piece or a find, it shows up here.')); return; }
      for (const it of items) {
        const msg = h('div', { class: 'iq-msg' });
        const decide = (approval, label, cls) => h('button', { class: cls || '', onclick: async (e) => {
          e.target.disabled = true;
          const { ok, j: r } = await call('POST', '/api/admin/pieces/' + it.id + '/approval', { approval });
          if (ok) loadApprovals(); else { msg.textContent = r.error || 'Failed'; e.target.disabled = false; }
        } }, label);
        const src = it.sourceName ? (it.sourceUrl ? h('a', { href: it.sourceUrl, target: '_blank', rel: 'noopener' }, it.sourceName) : it.sourceName) : '';
        root.append(h('div', { class: 'iq' },
          h('a', { href: '/p/' + it.id }, h('img', { src: it.imageUrl, alt: '' })),
          h('div', {},
            h('p', { class: 't' }, it.title, h('span', {}, ' · ' + (it.kind === 'find' ? 'Find' : (it.priceCents != null ? money(it.priceCents) : 'Not for sale')) + ' · ' + it.curator)),
            h('p', {}, it.channelTitle + ' · ' + day(it.createdAt)),
            src ? h('p', {}, (it.kind === 'find' ? 'Found at ' : 'Source: '), src) : '',
            it.description ? h('p', { class: 'm' }, it.description) : ''),
          h('div', { class: 'a' }, decide('approved', 'Approve'), decide('declined', 'Decline', 'ghost')), msg));
      }
    }
    loadApprovals();
    </script>`));
});

// --- Saved pieces: the hearts live in this browser; the server only fills in current titles, prices and photos. ---
app.get("/api/pieces/brief", async (req, res) => {
  const ids = String(req.query.ids ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 200);
  if (!ids.length) return void res.json([]);
  const rows = await db.select({ id: pieces.id, title: pieces.title, priceCents: pieces.priceCents, status: pieces.status, imageUrl: pieces.imageUrl })
    .from(pieces).where(and(inArray(pieces.id, ids), live));
  res.json(rows.map((r) => ({ ...r, imageUrl: thumbOf(r.imageUrl) })));
});
app.get("/saved", (_req, res) => {
  res.send(page("Saved pieces — Curators Row", `<header class="bare"><div class="ch-intro"><h1 class="line">Saved pieces <span class="soft">on this device</span></h1></div></header>
    <div class="wall"><div class="wall-in" id="savedWall"></div></div>
    <script>
    (async () => {
      const wallEl = document.getElementById('savedWall');
      const empty = () => { wallEl.innerHTML = '<div class="tile none"><span>Nothing saved yet. Tap the heart on any piece to keep it here.</span></div>'; };
      let ids = []; try { ids = JSON.parse(localStorage.getItem('cr-saved') || '[]'); } catch {}
      if (!ids.length) return empty();
      const rows = await fetch('/api/pieces/brief?ids=' + ids.join(',')).then((r) => r.json()).catch(() => []);
      const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
      const kept = ids.filter((id) => byId[id]);
      localStorage.setItem('cr-saved', JSON.stringify(kept)); // pieces a curator removed drop out
      if (!kept.length) return empty();
      const e = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
      const money = (c) => c == null ? '' : '$' + (c / 100).toLocaleString('en-US');
      wallEl.innerHTML = kept.map((id) => { const r = byId[id];
        return '<div class="tile saveable ' + e(r.status) + '"><div class="tile-img"><img src="' + e(r.imageUrl) + '" alt="' + e(r.title) + '" loading="lazy"></div><b><a class="tile-a" href="/p/' + e(r.id) + '">' + e(r.title) + '</a></b><span>' + (r.status === 'sold' ? 'Sold' : e(money(r.priceCents))) + '</span>'
          + '<button type="button" class="ib heart" data-save="' + e(r.id) + '" data-drop aria-pressed="true" aria-label="Remove ' + e(r.title) + '">${ICON.heart}</button></div>'; }).join('');
      window.dispatchEvent(new Event('storage'));
    })();
    </script>`));
});

app.get("/", async (req, res) => {
  const chs = await db.select({ id: channels.id, slug: channels.slug, title: channels.title, description: channels.description, curator: user.name, kind: channels.kind })
    .from(channels).innerJoin(user, eq(user.id, channels.curatorId)).orderBy(desc(channels.createdAt)).limit(48);
  const showHomes = await canSeeHomes(req);
  const cards: string[] = [];
  for (const c of chs) {
    if (c.kind === "homes" && !showHomes) continue;
    const ps = await db.select().from(pieces).where(and(eq(pieces.channelId, c.id), live)).orderBy(desc(pieces.createdAt));
    if (!ps.length) continue;
    const cover = ps.find((p) => p.status === "available") ?? ps[0];
    cards.push(tile(`/c/${c.slug}`, thumbOf(cover.imageUrl), c.title, `by ${c.curator} · ${ps.length} ${c.kind === "homes" ? "home" : "item"}${ps.length === 1 ? "" : "s"}`, "", ""));
  }
  res.send(page("Curators Row", `<header class="intro bare"><h1 class="sr">Collected channels</h1><p>Considered homes, furnishings and lighting.</p></header>
    ${cards.length ? wall(cards.join("")) : `<div class="intro bare" style="padding-top:28px"><p style="color:var(--muted)">New pieces are on their way.</p></div>`}`));
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError) return void res.status(400).json({ error: z.prettifyError(err) });
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
});

// One-time pass: size up cut-outs stored before pieces were made bigger (new uploads are already sized).
async function refitPieces() {
  if (!storageReady) return;
  const rows = await db.select({ id: pieces.id, imageUrl: pieces.imageUrl, photos: pieces.photos }).from(pieces).where(eq(pieces.fit, 0));
  let changed = 0;
  for (const r of rows) {
    try {
      const swap = async (u: string) => (await refitCutout(u).catch(() => null)) ?? u;
      const imageUrl = await swap(r.imageUrl);
      const photos: string[] = [];
      for (const u of r.photos) photos.push(await swap(u));
      if (imageUrl !== r.imageUrl || photos.some((u, i) => u !== r.photos[i])) changed++;
      await db.update(pieces).set({ imageUrl, photos, fit: 1 }).where(eq(pieces.id, r.id));
    } catch (e) { console.error("refit", r.id, (e as Error).message); }
  }
  if (rows.length) console.log(`refit: ${changed} of ${rows.length} pieces sized up`);
}

const port = Number(process.env.PORT ?? 3000);
await setupDatabase(ADMINS);
app.listen(port, () => {
  console.log(`Curators Row on :${port}`);
  fillSamplePhotos().catch((e) => console.error("sample photos:", (e as Error).message)).then(refitPieces);
});
startDigestScheduler();
