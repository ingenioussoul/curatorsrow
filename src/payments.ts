import { randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db/index.js";
import { channels, orders, payoutAccounts, pieces, user } from "./db/schema.js";
import { sendMail } from "./mail.js";
import { BASE_URL } from "./config.js";
import { RESERVE_MINUTES, feeFor, stripe, stripeReady, webhookReady } from "./stripe.js";
import { SAMPLE_DOMAIN } from "./sample.js";
import { esc, money, page } from "./views.js";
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

export const paymentsRouter = (getUser: GetUser, isAdmin: (email: string) => boolean) => {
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

  // --- Curator orders: what sold, who to ship to, and a one-click "shipped" that tells the buyer ---
  r.get("/api/orders", async (req, res) => {
    const u = await getUser(req);
    if (!u) return void res.status(401).json({ error: "Not signed in" });
    const rows = await db.select({
      id: orders.id, pieceId: orders.pieceId, title: orders.pieceTitle, imageUrl: pieces.imageUrl, buyerEmail: orders.buyerEmail,
      itemCents: orders.itemCents, shippingCents: orders.shippingCents, feeCents: orders.feeCents,
      shipTo: orders.shipTo, paidAt: orders.paidAt, shippedAt: orders.shippedAt, tracking: orders.tracking,
      status: orders.status, refundedAt: orders.refundedAt, refundedCents: orders.refundedCents,
    }).from(orders).innerJoin(pieces, eq(pieces.id, orders.pieceId))
      .where(and(eq(orders.curatorId, u.id), inArray(orders.status, ["paid", "refunded"]))).orderBy(desc(orders.paidAt));
    res.json({ orders: rows });
  });

  r.post("/api/orders/:id/ship", async (req, res) => {
    const u = await getUser(req);
    if (!u) return void res.status(401).json({ error: "Not signed in" });
    const b = z.object({ tracking: z.string().trim().max(200).optional() }).parse(req.body ?? {});
    const [o] = await db.update(orders).set({ shippedAt: new Date(), tracking: b.tracking || null })
      .where(and(eq(orders.id, req.params.id), eq(orders.curatorId, u.id), eq(orders.status, "paid"), sql`${orders.shippedAt} is null`)).returning();
    if (!o) return void res.status(404).json({ error: "Order not found, or already marked shipped." });
    if (o.buyerEmail) {
      try {
        await sendMail(o.buyerEmail, `Shipped: ${o.pieceTitle}`, emailShell({
          preview: `${u.name} has shipped ${o.pieceTitle}.`, heading: "Your order has shipped", sub: o.pieceTitle,
          body: para(`${esc(u.name)} has shipped your piece.`)
            + (o.tracking ? summary([["Tracking", o.tracking]]) : "")
            + para("Questions? Reply to this email and it reaches them directly.") + button("View the piece", `${BASE_URL}/p/${o.pieceId}`),
          footer: "Thanks for buying from Curators Row.",
        }), { replyTo: u.email });
      } catch (e) { console.error("[orders] shipped email failed:", (e as Error).message); }
    }
    res.json({ ok: true, shippedAt: o.shippedAt });
  });

  r.get("/orders", async (req, res) => {
    const u = await getUser(req);
    if (!u) return void res.redirect("/signin?next=/orders");
    res.send(page("Orders — Curators Row", `
      <header><div><h1>Orders</h1><p>What you've sold, and what still needs shipping.</p></div><nav><a href="/me">My channels</a></nav></header>
      <div id="orders"></div>
      <script>
      const h = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); }
        for (const c of kids.flat()) if (c != null) e.append(c); return e; };
      const money = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0 });
      const day = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      const thumb = (u) => (u.startsWith('/img/') && u.endsWith('.jpg')) ? u.slice(0, -4) + '-t.jpg' : u;
      async function ship(id, tracking) {
        const r = await fetch('/api/orders/' + id + '/ship', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tracking }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Could not save');
      }
      function card(o) {
        const total = o.itemCents + o.shippingCents, payout = total - o.feeCents;
        const act = h('div', { class: 'act' });
        if (o.status === 'refunded') {
          act.append(h('small', {}, 'Refunded ' + day(o.refundedAt)));
        } else if (o.shippedAt) {
          act.append(h('small', {}, 'Shipped ' + day(o.shippedAt)), o.tracking ? h('small', {}, o.tracking) : null);
        } else {
          const open = () => {
            const t = h('input', { placeholder: 'Tracking number (optional)', maxlength: '200' });
            const msg = h('small', {});
            act.replaceChildren(t, h('button', { onclick: async (e) => {
              e.target.disabled = true; msg.textContent = 'Saving…';
              try { await ship(o.id, t.value); load(); } catch (err) { msg.textContent = err.message; e.target.disabled = false; } } }, 'Confirm shipped'),
              h('button', { class: 'ghost', onclick: () => { act.replaceChildren(btn); } }, 'Cancel'), msg);
          };
          var btn = h('button', { onclick: open }, 'Mark shipped');
          act.append(btn);
        }
        return h('div', { class: 'order' },
          h('img', { src: thumb(o.imageUrl), alt: '' }),
          h('div', { class: 'main' },
            h('b', {}, o.title),
            h('small', {}, 'Sold ' + day(o.paidAt) + (o.buyerEmail ? ' to ' + o.buyerEmail : '')),
            h('div', { class: 'addr' }, o.shipTo || 'No address on file'),
            h('small', {}, 'Total ' + money(total) + ' · Your payout ' + money(payout)),
            o.refundedCents && o.status !== 'refunded' ? h('small', {}, 'Partly refunded: ' + money(o.refundedCents) + ' went back to the buyer') : null),
          act);
      }
      async function load() {
        const root = document.getElementById('orders');
        const r = await fetch('/api/orders'); const j = await r.json();
        root.replaceChildren();
        const live = j.orders.filter((o) => o.status === 'paid'), refunded = j.orders.filter((o) => o.status === 'refunded');
        const open = live.filter((o) => !o.shippedAt), done = live.filter((o) => o.shippedAt);
        if (!j.orders.length) { root.append(h('div', { class: 'msg' }, h('p', {}, 'No orders yet. When a piece sells, it shows up here with the shipping address.'))); return; }
        if (open.length) root.append(h('div', { class: 'sec' }, 'To ship (' + open.length + ')'), ...open.map(card));
        if (done.length) root.append(h('div', { class: 'sec' }, 'Shipped'), ...done.map(card));
        if (refunded.length) root.append(h('div', { class: 'sec' }, 'Refunded'), ...refunded.map(card));
      }
      load();
      </script>`));
  });

  // --- Admin: every sale across curators, and the refund button ---
  r.get("/api/admin/orders", async (req, res) => {
    const u = await getUser(req);
    if (!u || !isAdmin(u.email)) return void res.status(403).json({ error: "Admins only" });
    const rows = await db.select({
      id: orders.id, pieceId: orders.pieceId, title: orders.pieceTitle, buyerEmail: orders.buyerEmail, curator: user.name,
      itemCents: orders.itemCents, shippingCents: orders.shippingCents, feeCents: orders.feeCents,
      status: orders.status, paidAt: orders.paidAt, shippedAt: orders.shippedAt, refundedAt: orders.refundedAt, refundMode: orders.refundMode, refundedCents: orders.refundedCents,
    }).from(orders).innerJoin(user, eq(user.id, orders.curatorId))
      .where(and(inArray(orders.status, ["paid", "refunded"]), sql`${user.email} not like ${"%@" + SAMPLE_DOMAIN}`)).orderBy(desc(orders.paidAt));
    res.json({ orders: rows });
  });

  // Refund the buyer, in full or in part (several partial refunds are fine until the order total is reached).
  // `absorb`: Curators Row pays it from its own balance and the curator keeps their payout.
  // `recover`: the curator's share is pulled back from their Stripe balance (reverse_transfer), and the platform fee on that part is returned to them too.
  r.post("/api/admin/orders/:id/refund", async (req, res) => {
    const u = await getUser(req);
    if (!u || !isAdmin(u.email)) return void res.status(403).json({ error: "Admins only" });
    if (!stripeReady) return void res.status(503).json({ error: "Stripe isn't switched on." });
    const b = z.object({
      mode: z.enum(["absorb", "recover"]), amountCents: z.number().int().positive().optional(),
      relist: z.boolean().optional(), note: z.string().trim().max(300).optional(),
    }).parse(req.body ?? {});
    const [cur] = await db.select().from(orders).where(and(eq(orders.id, req.params.id), eq(orders.status, "paid")));
    if (!cur) return void res.status(409).json({ error: "This order isn't refundable (already fully refunded, or not paid)." });
    const total = cur.itemCents + cur.shippingCents, remaining = total - cur.refundedCents;
    const amount = b.amountCents ?? remaining;
    if (amount < 1 || amount > remaining) return void res.status(400).json({ error: `Enter an amount between $0.01 and ${money(remaining)}.` });
    // Claim the amount atomically so a double click or two admins can't refund more than was paid.
    const full = amount === remaining;
    const [o] = await db.update(orders).set({
      refundedCents: sql`${orders.refundedCents} + ${amount}`, refundMode: b.mode, refundNote: b.note || null, refundedAt: new Date(),
      ...(full ? { status: "refunded" as const } : {}),
    }).where(and(eq(orders.id, cur.id), eq(orders.status, "paid"), sql`${orders.refundedCents} + ${amount} <= ${total}`)).returning();
    if (!o) return void res.status(409).json({ error: "This order was just refunded. Reload and check the amount left." });
    const undo = () => db.update(orders).set({ refundedCents: sql`${orders.refundedCents} - ${amount}`, status: "paid", refundedAt: cur.refundedAt, refundMode: cur.refundMode, refundNote: cur.refundNote }).where(eq(orders.id, o.id));
    try {
      let pi = o.stripePaymentIntent;
      if (!pi) { // orders paid before we stored it
        const sess = await stripe.checkout.sessions.retrieve(o.stripeSessionId);
        pi = typeof sess.payment_intent === "string" ? sess.payment_intent : sess.payment_intent?.id ?? null;
        if (pi) await db.update(orders).set({ stripePaymentIntent: pi }).where(eq(orders.id, o.id));
      }
      if (!pi) throw new Error("No payment found for this order in Stripe.");
      await stripe.refunds.create({ payment_intent: pi, amount, ...(b.mode === "recover" ? { reverse_transfer: true, refund_application_fee: true } : {}), metadata: { orderId: o.id, mode: b.mode } },
        { idempotencyKey: `refund-${o.id}-${b.mode}-${amount}-${cur.refundedCents}` });
    } catch (e) {
      await undo();
      const msg = (e as Error).message;
      console.error("[stripe] refund failed:", msg);
      return void res.status(502).json({ error: b.mode === "recover" ? `Stripe couldn't pull it back from the curator: ${msg}. You can refund again and absorb it instead.` : `Stripe refused the refund: ${msg}` });
    }
    const relist = full && (b.relist ?? !o.shippedAt);
    if (relist) await db.update(pieces).set({ status: "available", reservedUntil: null }).where(eq(pieces.id, o.pieceId));
    const [c] = await db.select({ email: user.email, name: user.name }).from(user).where(eq(user.id, o.curatorId));
    const left = total - o.refundedCents;
    const what = full ? "refunded" : "partly refunded";
    try {
      if (o.buyerEmail) await sendMail(o.buyerEmail, `Refund: ${o.pieceTitle}`, emailShell({
        preview: `${money(amount)} is on its way back to you.`, heading: full ? "Your refund is on its way" : "A partial refund is on its way", sub: o.pieceTitle,
        body: summary([["Refunded", money(amount)], ...(full ? [] : [["Order total", money(total)] as [string, string]])], true)
          + para("This goes back to the card you paid with. Banks usually take 5 to 10 business days to show it.") + (b.note ? para(esc(b.note)) : ""),
        footer: "Questions? Reply to this email.",
      }));
      if (c && !c.email.endsWith("@" + SAMPLE_DOMAIN)) await sendMail(c.email, `Refunded: ${o.pieceTitle}`, emailShell({
        preview: `${o.pieceTitle} was ${what}.`, heading: full ? `${o.pieceTitle} was refunded` : `Part of ${o.pieceTitle} was refunded`, sub: full ? "Order cancelled" : "The order still stands",
        body: para(b.mode === "recover"
          ? `The buyer was refunded ${esc(money(amount))}. Your share of that was returned from your Stripe balance.`
          : `The buyer was refunded ${esc(money(amount))}. <b>Curators Row covered the cost</b>, so your payout is unchanged.`)
          + (full ? "" : para(`The order total was ${esc(money(total))}; ${esc(money(left))} of it still stands. Please still ship the piece.`))
          + (b.note ? para(`Note: ${esc(b.note)}`) : "") + (relist ? para("The piece is back on sale.") : ""),
        footer: "Questions about this refund? Reply to this email.",
      }), { replyTo: u.email });
    } catch (e) { console.error("[refund] email failed:", (e as Error).message); }
    res.json({ ok: true, relisted: relist, refundedCents: o.refundedCents, remainingCents: left });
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
  const pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id ?? null;
  const [o] = await db.update(orders).set({ status: "paid", paidAt: new Date(), buyerEmail: buyer, shipTo, stripePaymentIntent: pi })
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
