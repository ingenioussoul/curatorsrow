import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db/index.js";
import { channels, orders, payoutAccounts, pieces, user } from "./db/schema.js";
import { sendMail } from "./mail.js";
import { BASE_URL } from "./config.js";
import { RESERVE_MINUTES, feeFor, stripe, stripeReady, webhookReady } from "./stripe.js";
import { SAMPLE_DOMAIN } from "./sample.js";
import { esc, money } from "./views.js";
import { button, emailShell, p as para, summary } from "./emailTemplate.js";

type GetUser = (req: Request) => Promise<{ id: string; name: string; email: string } | null>;

// A curator can take payments once their Connect account can accept charges.
export async function payoutStatus(curatorId: string) {
  const [row] = await db.select().from(payoutAccounts).where(eq(payoutAccounts.curatorId, curatorId));
  if (!stripeReady) return { enabled: false, connected: !!row, ready: false };
  if (row && !row.chargesEnabled) {
    try {
      const acct = await stripe.accounts.retrieve(row.stripeAccountId);
      if (acct.charges_enabled) {
        await db.update(payoutAccounts).set({ chargesEnabled: true }).where(eq(payoutAccounts.curatorId, curatorId));
        return { enabled: true, connected: true, ready: true };
      }
    } catch (e) { console.error("[stripe] account check failed:", (e as Error).message); }
  }
  return { enabled: true, connected: !!row, ready: !!row?.chargesEnabled };
}

export const paymentsRouter = (getUser: GetUser) => {
  const r = Router();

  // Curator -> Stripe's own onboarding page (identity, bank, tax). Used as the button target and as Stripe's refresh link.
  r.get("/connect/start", async (req, res) => {
    const u = await getUser(req);
    if (!u) return void res.redirect("/signin?next=/me");
    if (!stripeReady) return void res.redirect("/me?payouts=off");
    try {
      let [row] = await db.select().from(payoutAccounts).where(eq(payoutAccounts.curatorId, u.id));
      if (!row) {
        const acct = await stripe.accounts.create({
          type: "express", email: u.email, country: "US",
          capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
          business_profile: { name: u.name, url: BASE_URL },
          metadata: { curatorId: u.id },
        });
        [row] = await db.insert(payoutAccounts).values({ curatorId: u.id, stripeAccountId: acct.id }).returning();
      }
      const link = await stripe.accountLinks.create({
        account: row.stripeAccountId, type: "account_onboarding",
        refresh_url: `${BASE_URL}/connect/start`, return_url: `${BASE_URL}/me?payouts=back`,
      });
      res.redirect(link.url);
    } catch (e) {
      console.error("[stripe] connect start failed:", (e as Error).message);
      res.redirect("/me?payouts=error");
    }
  });

  // Buyer -> Stripe Checkout. One-of-a-kind: the piece is held for the checkout window.
  r.post("/api/pieces/:id/checkout", async (req, res) => {
    if (!stripeReady) return void res.status(503).json({ error: "Checkout isn't switched on yet." });
    const [p] = await db.select({
      id: pieces.id, title: pieces.title, priceCents: pieces.priceCents, shippingCents: pieces.shippingCents,
      imageUrl: pieces.imageUrl, status: pieces.status, curatorId: channels.curatorId, curatorEmail: user.email,
      acct: payoutAccounts.stripeAccountId, ready: payoutAccounts.chargesEnabled,
    }).from(pieces).innerJoin(channels, eq(channels.id, pieces.channelId)).innerJoin(user, eq(user.id, channels.curatorId))
      .leftJoin(payoutAccounts, eq(payoutAccounts.curatorId, channels.curatorId)).where(eq(pieces.id, req.params.id));
    if (!p) return void res.status(404).json({ error: "Piece not found" });
    if (p.status !== "available") return void res.status(409).json({ error: "This piece has sold." });
    if (!p.acct || !p.ready || p.curatorEmail.endsWith("@" + SAMPLE_DOMAIN) || !p.priceCents || p.priceCents < 50)
      return void res.status(409).json({ error: "This piece can't be bought online yet. Ask the curator about it instead." });

    // Take the hold atomically so two buyers can't both pay for one piece.
    const held = await db.update(pieces)
      .set({ reservedUntil: sql`now() + make_interval(mins => ${RESERVE_MINUTES})` })
      .where(and(eq(pieces.id, p.id), eq(pieces.status, "available"), sql`(${pieces.reservedUntil} is null or ${pieces.reservedUntil} < now())`))
      .returning({ id: pieces.id });
    if (!held.length) return void res.status(409).json({ error: "Someone is checking out with this piece right now. Try again in a few minutes." });

    const total = p.priceCents + p.shippingCents;
    try {
      const s = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [
          { quantity: 1, price_data: { currency: "usd", unit_amount: p.priceCents, product_data: { name: p.title } } },
          ...(p.shippingCents > 0 ? [{ quantity: 1, price_data: { currency: "usd", unit_amount: p.shippingCents, product_data: { name: "Shipping" } } }] : []),
        ],
        shipping_address_collection: { allowed_countries: ["US"] },
        payment_intent_data: { application_fee_amount: feeFor(total), transfer_data: { destination: p.acct }, metadata: { pieceId: p.id } },
        metadata: { pieceId: p.id },
        expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
        success_url: `${BASE_URL}/p/${p.id}?paid=1`,
        cancel_url: `${BASE_URL}/p/${p.id}`,
      });
      await db.insert(orders).values({
        id: randomUUID(), pieceId: p.id, curatorId: p.curatorId, pieceTitle: p.title,
        itemCents: p.priceCents, shippingCents: p.shippingCents, feeCents: feeFor(total), stripeSessionId: s.id,
      });
      res.json({ url: s.url });
    } catch (e) {
      console.error("[stripe] checkout failed:", (e as Error).message);
      await db.update(pieces).set({ reservedUntil: null }).where(eq(pieces.id, p.id));
      res.status(502).json({ error: "Couldn't start checkout. Please try again." });
    }
  });
  return r;
};

// Stripe -> us. Must receive the raw body so the signature can be checked.
export async function stripeWebhook(req: Request, res: Response) {
  if (!webhookReady) return void res.status(503).send("webhook not configured");
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, String(req.headers["stripe-signature"] ?? ""), process.env.STRIPE_WEBHOOK_SECRET!);
  } catch { return void res.status(400).send("bad signature"); }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      await onPaid(event.data.object as unknown as Record<string, any>);
    } else if (event.type === "checkout.session.expired") {
      const s = event.data.object as { id: string };
      const [o] = await db.update(orders).set({ status: "expired" }).where(and(eq(orders.stripeSessionId, s.id), eq(orders.status, "pending"))).returning();
      if (o) await db.update(pieces).set({ reservedUntil: null }).where(and(eq(pieces.id, o.pieceId), eq(pieces.status, "available")));
    }
  } catch (e) {
    console.error("[stripe] webhook handling failed:", (e as Error).message);
    return void res.status(500).send("retry"); // Stripe will resend
  }
  res.json({ received: true });
}

async function onPaid(s: Record<string, any>) {
  if (s.payment_status && s.payment_status !== "paid") return;
  const ship = s.collected_information?.shipping_details ?? s.shipping_details ?? null;
  const a = ship?.address;
  const shipTo = ship ? [ship.name, a?.line1, a?.line2, [a?.city, a?.state, a?.postal_code].filter(Boolean).join(" "), a?.country].filter(Boolean).join("\n") : null;
  const buyer: string | null = s.customer_details?.email ?? null;
  // Idempotent: only the first delivery flips pending -> paid.
  const [o] = await db.update(orders).set({ status: "paid", paidAt: new Date(), buyerEmail: buyer, shipTo })
    .where(and(eq(orders.stripeSessionId, s.id), sql`${orders.status} <> 'paid'`)).returning();
  if (!o) return;
  await db.update(pieces).set({ status: "sold", reservedUntil: null }).where(eq(pieces.id, o.pieceId));

  const [c] = await db.select({ email: user.email, name: user.name }).from(user).where(eq(user.id, o.curatorId));
  const total = o.itemCents + o.shippingCents;
  const lines = `${o.pieceTitle}: ${money(o.itemCents)}${o.shippingCents ? `, shipping ${money(o.shippingCents)}` : ", free shipping"}. Total ${money(total)}.`;
  const rows: [string, string][] = [[o.pieceTitle, money(o.itemCents)], ["Shipping", o.shippingCents ? money(o.shippingCents) : "Free"], ["Total", money(total)]];
  const pieceUrl = `${BASE_URL}/p/${o.pieceId}`;
  if (c && !c.email.endsWith("@" + SAMPLE_DOMAIN)) {
    const you = total - o.feeCents;
    const sellerRows: [string, string][] = [...rows.slice(0, 2), ["Curators Row fee", `-${money(o.feeCents)}`], ["Your payout", money(you)]];
    await sendMail(c.email, `Sold: ${o.pieceTitle}`, emailShell({
      preview: `${o.pieceTitle} sold for ${money(total)}. Ship to ${shipTo?.split("\n")[0] ?? "the buyer"}.`,
      heading: `${o.pieceTitle} sold`, sub: "Time to ship it",
      body: summary(sellerRows, true)
        + para(`Your payout of <b>${esc(money(you))}</b> goes to your Stripe account.`)
        + `<p style="margin:0 0 6px;font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#7b775f">Ship to</p>`
        + `<p style="margin:0 0 18px;font-size:17px;line-height:1.5;color:#2b2a1e">${esc(shipTo ?? "(no address given)").replace(/\n/g, "<br>")}</p>`
        + para(`Buyer: ${esc(buyer ?? "")}. Reply to this email to reach them.`),
      footer: "This sale was processed through Curators Row and Stripe. Your payout details are in your Stripe dashboard.",
    }), { replyTo: buyer ?? undefined });
  }
  if (buyer) {
    await sendMail(buyer, `Your order: ${o.pieceTitle}`, emailShell({
      preview: `Thank you. ${c?.name ?? "The curator"} will ship ${o.pieceTitle} to you.`,
      heading: "Thank you for your order", sub: o.pieceTitle,
      body: summary(rows, true)
        + para(`${esc(c?.name ?? "The curator")} will ship this to the address you gave:`)
        + `<p style="margin:0 0 18px;font-size:16px;line-height:1.5">${esc(shipTo ?? "").replace(/\n/g, "<br>")}</p>`
        + para("Questions about shipping? Reply to this email and it reaches them directly.") + button("View the piece", pieceUrl),
      footer: "This is your receipt. Payment is handled securely by Stripe.",
    }), { replyTo: c?.email });
  }
}
