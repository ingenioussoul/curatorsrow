import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "./db/index.js";
import { channels, followers, pieces, user } from "./db/schema.js";
import { BASE_URL } from "./config.js";
import { sendMail } from "./mail.js";
import { esc, money } from "./views.js";
import { thumbOf } from "./storage.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const abs = (u: string) => (u.startsWith("/") ? BASE_URL + u : u);

type Piece = typeof pieces.$inferSelect;

function emailHtml(curator: string, ch: { title: string; slug: string }, items: Piece[], unsub: string) {
  const link = `${BASE_URL}/c/${ch.slug}`;
  const cell = (p: Piece) => `<td width="50%" valign="top" style="padding:0 6px 16px">
    <a href="${link}" style="text-decoration:none;color:#2b2a1e"><div style="background:#e7e4d0;padding:10px"><img src="${esc(abs(thumbOf(p.imageUrl)))}" alt="${esc(p.title)}" width="100%" style="display:block;width:100%;height:auto"></div>
    <div style="margin-top:8px;font-size:16px">${esc(p.title)}</div><div style="color:#7b775f;font-style:italic">${esc(money(p.priceCents))}</div></a></td>`;
  const rows: string[] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(`<tr>${cell(items[i])}${items[i + 1] ? cell(items[i + 1]) : "<td></td>"}</tr>`);
  return `<div style="font:16px/1.55 Georgia,'Iowan Old Style',serif;color:#2b2a1e;background:#f3f1e4;max-width:560px;margin:0 auto;padding:28px">
    <div style="font-size:24px">${esc(ch.title)}</div>
    <div style="color:#7b775f;font-style:italic;margin-bottom:20px">New from ${esc(curator)} · ${items.length} piece${items.length === 1 ? "" : "s"}</div>
    <table width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed">${rows.join("")}</table>
    <p><a href="${link}" style="color:#454d28">See the whole channel →</a></p>
    <p style="color:#7b775f;font-size:13px;margin-top:32px">You follow this channel on Curators Row. <a href="${unsub}" style="color:#7b775f">Unsubscribe</a></p></div>`;
}

// One email per follower per channel, covering everything new since they followed.
// Pieces are claimed (marked announced) BEFORE sending, so a second run, a
// restart, or two servers can never send the same piece twice.
export async function runDigest() {
  const result = { channels: 0, pieces: 0, emails: 0, failed: 0 };
  const pending = await db.selectDistinct({ id: pieces.channelId }).from(pieces).where(isNull(pieces.notifiedAt));
  for (const { id } of pending) {
    const claimed = await db.update(pieces).set({ notifiedAt: new Date() })
      .where(and(eq(pieces.channelId, id), isNull(pieces.notifiedAt))).returning();
    const fresh = claimed.filter((p) => p.status === "available").sort((a, b) => +a.createdAt - +b.createdAt);
    if (!fresh.length) continue;
    const [ch] = await db.select().from(channels).where(eq(channels.id, id));
    if (!ch) continue;
    const [cur] = await db.select({ name: user.name }).from(user).where(eq(user.id, ch.curatorId));
    const subs = await db.select().from(followers)
      .where(and(eq(followers.channelId, id), isNotNull(followers.confirmedAt))).orderBy(asc(followers.createdAt));
    result.channels++; result.pieces += fresh.length;
    for (const f of subs) {
      const mine = fresh.filter((p) => +p.createdAt >= +f.confirmedAt!).slice(0, 12);
      if (!mine.length) continue;
      const unsub = `${BASE_URL}/unsubscribe?token=${f.token}`;
      try {
        await sendMail(f.email, `New in ${ch.title}: ${mine.length} piece${mine.length === 1 ? "" : "s"}`,
          emailHtml(cur?.name ?? "the curator", ch, mine, unsub),
          { text: `New in ${ch.title} from ${cur?.name ?? "the curator"}:\n${mine.map((p) => `- ${p.title} ${money(p.priceCents)}`).join("\n")}\n\n${BASE_URL}/c/${ch.slug}\n\nUnsubscribe: ${unsub}`,
            headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
        result.emails++;
      } catch (e) { result.failed++; console.error("[digest] send failed:", (e as Error).message); }
      await sleep(600); // stay under Resend's per-second limit
    }
  }
  if (result.channels) console.log("[digest]", result);
  return result;
}

// Once a day at DIGEST_HOUR (local to DIGEST_TZ). Safe to re-run: see above.
export function startDigestScheduler() {
  const tz = process.env.DIGEST_TZ ?? "America/Chicago";
  const hour = Number(process.env.DIGEST_HOUR ?? 17);
  let lastDay = "";
  setInterval(async () => {
    const now = new Date();
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hour12: false }).format(now)) % 24;
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now);
    if (h !== hour || day === lastDay) return;
    lastDay = day;
    try { await runDigest(); } catch (e) { console.error("[digest] run failed:", (e as Error).message); }
  }, 5 * 60 * 1000).unref();
  console.log(`Daily digest at ${hour}:00 ${tz}`);
}
