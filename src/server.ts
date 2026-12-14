import "dotenv/config";
import { randomUUID, randomBytes } from "node:crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import { toNodeHandler, fromNodeHeaders } from "better-auth/node";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { auth } from "./auth.js";
import { db } from "./db/index.js";
import { channels, followers, pieces, user } from "./db/schema.js";
import { sendMail } from "./mail.js";
import { esc, money, page } from "./views.js";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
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
  await auth.api.signInMagicLink({ body: { email }, headers: fromNodeHeaders(req.headers) });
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

app.get("/", (_req, res) => void res.send(page("Curators Row", `<header><h1>Curators Row</h1><p>Invite only.</p></header>`)));

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError) return void res.status(400).json({ error: z.prettifyError(err) });
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Curators Row on :${port}`));
