import { randomUUID } from "node:crypto";
import { eq, like, sql } from "drizzle-orm";
import { db } from "./db/index.js";
import { channels, pieces, user } from "./db/schema.js";
import { SAMPLE } from "./sampleData.js";
import { deletePhoto, saveCutout, savePhoto, storageReady } from "./storage.js";

// Sample curators use this reserved, undeliverable domain, so they are easy to
// find, can never receive email, and can be removed in one step.
export const SAMPLE_DOMAIN = "sample.invalid";
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
const priceFor = (i: number) => [4800, 9500, 14000, 22000, 6800, 32000, 18500, 12500][i % 8];

export async function sampleStatus() {
  const rows = await db.select({ id: user.id }).from(user).where(like(user.email, `%@${SAMPLE_DOMAIN}`));
  const ids = rows.map((r) => r.id);
  if (!ids.length) return { curators: 0, channels: 0, pieces: 0 };
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(channels).where(sql`${channels.curatorId} in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  const [p] = await db.select({ n: sql<number>`count(*)::int` }).from(pieces)
    .innerJoin(channels, eq(channels.id, pieces.channelId)).where(sql`${channels.curatorId} in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  return { curators: ids.length, channels: c.n, pieces: p.n };
}

// With photo storage set up, sample photos go through the same background
// removal as a curator's upload; otherwise they link to The Met directly.
async function samplePhoto(url: string): Promise<string> {
  if (!storageReady) return url;
  try {
    const r = await fetch(url);
    if (!r.ok) return url;
    const buf = Buffer.from(await r.arrayBuffer());
    return (await saveCutout(buf)) ?? (await savePhoto(buf));
  } catch { return url; }
}

const sampleCuratorIds = async () =>
  (await db.select({ id: user.id }).from(user).where(like(user.email, `%@${SAMPLE_DOMAIN}`))).map((r) => r.id);

// Safe to press twice: existing sample curators and channels are left alone.
export async function addSample() {
  const before = await sampleStatus();
  for (const cur of SAMPLE.curators) {
    await db.insert(user).values({ id: randomUUID(), name: cur.name, email: cur.email, bio: cur.bio, emailVerified: true })
      .onConflictDoUpdate({ target: user.email, set: { bio: sql`coalesce(${user.bio}, ${cur.bio})` } });
    const [u] = await db.select({ id: user.id }).from(user).where(eq(user.email, cur.email));
    for (const ch of cur.channels) {
      const slug = `${slugify(ch.title)}-sample`;
      const [made] = await db.insert(channels).values({ id: randomUUID(), curatorId: u.id, slug, title: ch.title, description: ch.description })
        .onConflictDoNothing().returning({ id: channels.id });
      if (!made) continue;
      const now = Date.now();
      const urls: string[] = [];
      for (const p of ch.pieces) urls.push(await samplePhoto(p.url)); // one at a time: cut-outs are heavy
      await db.insert(pieces).values(ch.pieces.map((p, i) => ({
        id: randomUUID(), channelId: made.id, title: p.title, imageUrl: urls[i],
        description: [p.date, "The Metropolitan Museum of Art, Open Access"].filter(Boolean).join(" · "),
        priceCents: priceFor(i), status: (i === 2 || i === 5 ? "sold" : "available") as "sold" | "available",
        createdAt: new Date(now - i * 3_600_000),
        notifiedAt: new Date(), // never announced to followers
      })));
    }
  }
  const after = await sampleStatus();
  return { ...after, added: after.pieces - before.pieces };
}

export async function removeSample() {
  const before = await sampleStatus();
  const ids = await sampleCuratorIds();
  const imgs = ids.length ? await db.select({ imageUrl: pieces.imageUrl }).from(pieces).innerJoin(channels, eq(channels.id, pieces.channelId))
    .where(sql`${channels.curatorId} in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`) : [];
  await db.delete(user).where(like(user.email, `%@${SAMPLE_DOMAIN}`)); // channels, pieces, followers cascade
  for (const i of imgs) await deletePhoto(i.imageUrl); // our stored copies only; Met links are left alone
  return before;
}
