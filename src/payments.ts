import { randomBytes, randomUUID } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db/index.js";
import { channels, inquiries, orders, payoutAccounts, pieces, user } from "./db/schema.js";
import { sendMail } from "./mail.js";
import { BASE_URL } from "./config.js";
const SUPPORT = process.env.SUPPORT_EMAIL ?? "hello@curatorsrow.com";
import { feeFor, stripe, stripeReady, webhookReady } from "./stripe.js";
import { SAMPLE_DOMAIN } from "./sample.js";
import { thumbOf } from "./storage.js";
import { CLIENT_JS, esc, money, page } from "./views.js";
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

export const HOLD_HOURS = 48;
const absUrl = (u: string) => (u.startsWith("/") ? BASE_URL + u : u);
const whenText = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: process.env.DIGEST_TZ ?? "America/Chicago", weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "").replace(" AM", " am").replace(" PM", " pm");

async function loadBuyable(id: string) {
  const [p] = await db.select({
    id: pieces.id, title: pieces.title, priceCents: pieces.priceCents, shippingCents: pieces.shippingCents,
    imageUrl: pieces.imageUrl, status: pieces.status, curatorId: channels.curatorId, curatorEmail: user.email, curatorName: user.name,
    channelTitle: channels.title, channelSlug: channels.slug,
    acct: payoutAccounts.stripeAccountId, ready: payoutAccounts.chargesEnabled, kind: channels.kind,
  }).from(pieces).innerJoin(channels, eq(channels.id, pieces.channelId)).innerJoin(user, eq(user.id, channels.curatorId))
    .leftJoin(payoutAccounts, eq(payoutAccounts.curatorId, channels.curatorId)).where(eq(pieces.id, id));
  return p ?? null;
}
// Why this piece can't be paid for online right now, or null if it can.
function cantBuy(p: Awaited<ReturnType<typeof loadBuyable>>) {
  if (!p) return "Piece not found";
  if (!stripeReady) return "Checkout isn't switched on yet.";
  if (p.kind === "homes") return "Homes aren't sold here.";
  if (p.status !== "available") return "This piece has sold.";
  if (!p.priceCents || p.priceCents < 50) return "This piece needs a price of at least $0.50 first.";
  if (p.curatorEmail.endsWith("@" + SAMPLE_DOMAIN)) return "Sample pieces can't be bought.";
  if (!p.acct || !p.ready) return `${p.curatorName} hasn't finished setting up payouts, so this piece can't be paid for yet.`;
  return null;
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
    const admin = isAdmin(u.email);
    let salesSub = "";
    if (admin) {
      const [t] = await db.select({
        toShip: sql<number>`count(*) filter (where ${orders.status} = 'paid' and ${orders.shippedAt} is null)::int`,
        monthCents: sql<number>`coalesce(sum(${orders.itemCents} + ${orders.shippingCents} - ${orders.refundedCents}) filter (where ${orders.paidAt} >= date_trunc('month', now())), 0)::int`,
      }).from(orders).where(inArray(orders.status, ["paid", "refunded"]));
      salesSub = `${money(t.monthCents)} this month${t.toShip ? ` · <b class="due">${t.toShip} order${t.toShip === 1 ? "" : "s"} to ship</b>` : ""}`;
    }
    res.send(page("Orders — Curators Row", `
      <header><div><h1>Orders</h1><p>${admin ? "Every sale across curators, yours included. Ship your own; refund any." : "What you've sold, and what still needs shipping."}</p></div></header>
      ${admin ? "" : `<div id="orders"></div>`}
      ${admin ? `    <div class="msg" id="sales-sec"><h2>All sales</h2><p class="sub">${salesSub}</p><p style="font-size:14px">Refund all or part; it always goes back to the buyer.</p><div id="sales"></div></div>
      <script>
      async function call(method, url, body) {
        const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
        return { ok: r.ok, j: await r.json().catch(() => ({})) };
      }
    const ME = ${JSON.stringify(u.id)};
    function shipPanel(o, slot) {
      const t = h('input', { placeholder: 'Tracking number (optional)', maxlength: '200' }), msg = h('small', {});
      const go = h('button', { onclick: async () => {
        go.disabled = true; msg.textContent = 'Saving…';
        try { await ship(o.id, t.value); loadSales(); } catch (err) { msg.textContent = err.message; go.disabled = false; }
      } }, 'Confirm shipped');
      slot.replaceChildren(h('div', { class: 'refund' }, t, h('div', { class: 'acts left' }, go, h('button', { class: 'ghost', onclick: () => slot.replaceChildren() }, 'Cancel')), msg));
    }
    function refundPanel(o, slot) {
      const total = o.itemCents + o.shippingCents, left = total - (o.refundedCents || 0), name = 'mode' + o.id;
      const absorb = h('input', { type: 'radio', name, value: 'absorb', checked: '' });
      const recover = h('input', { type: 'radio', name, value: 'recover' });
      const amount = h('input', { type: 'number', min: '0.01', step: '0.01', max: String(left / 100), value: String(left / 100), inputmode: 'decimal' });
      const relist = h('input', { type: 'checkbox' }); relist.checked = !o.shippedAt;
      const relistRow = h('label', {}, relist, ' Put the piece back on sale');
      const note = h('input', { placeholder: 'Reason (optional, included in the emails)', maxlength: '300' });
      const msg = h('small', {});
      const cents = () => Math.round(parseFloat(amount.value || '0') * 100);
      const go = h('button', { onclick: async () => {
        const c = cents();
        if (!(c >= 1 && c <= left)) { msg.textContent = 'Enter an amount from $0.01 up to ' + money(left) + '.'; return; }
        if (!confirm('Refund ' + money(c) + ' to ' + (o.buyerEmail || 'the buyer') + '? This cannot be undone.')) return;
        go.disabled = true; msg.textContent = 'Refunding…';
        const mode = recover.checked ? 'recover' : 'absorb';
        const { ok, j } = await call('POST', '/api/admin/orders/' + o.id + '/refund', { mode, amountCents: c, relist: relist.checked, note: note.value || undefined });
        if (ok) { loadSales(); } else { msg.textContent = j.error || 'Failed'; go.disabled = false; }
      } }, 'Refund ' + money(left));
      amount.addEventListener('input', () => { const c = cents(); go.textContent = 'Refund ' + (c >= 1 ? money(c) : ''); relistRow.style.display = c === left ? '' : 'none'; });
      slot.replaceChildren(h('div', { class: 'refund' },
        h('label', {}, 'Amount to refund (up to ' + money(left) + ')'), amount,
        h('label', {}, absorb, ' I will absorb the cost. The curator keeps their payout.'),
        h('label', {}, recover, ' Recover it from the curator. It comes out of their Stripe balance.'),
        relistRow,
        note, h('div', { class: 'acts left' }, go, h('button', { class: 'ghost', onclick: () => slot.replaceChildren() }, 'Cancel')), msg));
    }
    async function loadSales() {
      const root = document.getElementById('sales'); const { j } = await call('GET', '/api/admin/orders');
      root.replaceChildren();
      if (!j.orders || !j.orders.length) { root.append(h('small', {}, 'No sales yet.')); return; }
      for (const o of j.orders) {
        const total = o.itemCents + o.shippingCents; const slot = h('div', {});
        const how = o.refundMode === 'recover' ? ' (recovered from curator)' : ' (absorbed)';
        const status = o.status === 'refunded' ? 'Refunded ' + day(o.refundedAt) + how : (o.refundedCents ? 'Partly refunded ' + money(o.refundedCents) + how + ', ' + (o.shippedAt ? 'shipped' : 'not shipped') : (o.shippedAt ? 'Shipped' : 'Paid, not shipped'));
        root.append(h('div', { class: 'sale' },
          h('div', {}, h('b', {}, o.title), h('small', {}, day(o.paidAt) + ' · ' + (o.curatorId === ME ? 'You' : o.curator) + ' to ' + (o.buyerEmail || 'buyer')), h('small', {}, money(total) + ' · ' + status),
            o.curatorId === ME && o.shipTo && !o.shippedAt && o.status === 'paid' ? h('div', { class: 'addr' }, o.shipTo) : null),
          h('div', { class: 'acts left' },
            o.curatorId === ME && o.status === 'paid' && !o.shippedAt ? h('button', { onclick: () => shipPanel(o, slot) }, 'Mark shipped') : null,
            o.status === 'paid' ? h('button', { class: 'ghost', onclick: () => refundPanel(o, slot) }, 'Refund') : null), slot));
      }
    }
    loadSales();
      </script>` : ""}
      <script>
      ${CLIENT_JS}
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
          act.append(h('small', {}, 'Shipped ' + day(o.shippedAt))); if (o.tracking) act.append(h('small', {}, o.tracking));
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
      if (document.getElementById('orders')) load();
      </script>`));
  });

  // --- Admin: every sale across curators, and the refund button ---
  r.get("/api/admin/orders", async (req, res) => {
    const u = await getUser(req);
    if (!u || !isAdmin(u.email)) return void res.status(403).json({ error: "Admins only" });
    const rows = await db.select({
      id: orders.id, pieceId: orders.pieceId, title: orders.pieceTitle, buyerEmail: orders.buyerEmail, curator: user.name, curatorId: orders.curatorId, shipTo: orders.shipTo, tracking: orders.tracking,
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

  // Every piece is sold by invitation, so there is no public checkout any more.
  r.post("/api/pieces/:id/checkout", (_req, res) => {
    res.status(409).json({ error: "Every piece is offered by invitation. Send an inquiry from the piece page." });
  });

  // --- Inquiries: buyers ask, the admin invites one of them to purchase. ---
  // Sign as the admin's full name; fall back to the host's name when the account name is just a label.
  const signer = (name: string) => (/\s/.test(name.trim()) ? name.trim() : (process.env.HOST_NAME ?? "Christopher"));
  const isAdminReq = async (req: Request) => { const u = await getUser(req); return u && isAdmin(u.email) ? u : null; };

  r.get("/api/admin/inquiries", async (req, res) => {
    if (!(await isAdminReq(req))) return void res.status(403).json({ error: "Admins only" });
    const rows = await db.select({
      id: inquiries.id, name: inquiries.name, email: inquiries.email, phone: inquiries.phone, message: inquiries.message,
      status: inquiries.status, token: inquiries.token, heldUntil: inquiries.heldUntil, createdAt: inquiries.createdAt,
      pieceId: pieces.id, kind: pieces.kind, title: pieces.title, imageUrl: pieces.imageUrl, priceCents: pieces.priceCents, pieceStatus: pieces.status, curator: user.name,
      paidCents: sql<number | null>`(select o.item_cents + o.shipping_cents from ${orders} o where o.piece_id = ${pieces.id} and o.status = 'paid' limit 1)`,
      feeCents: sql<number | null>`(select o.fee_cents from ${orders} o where o.piece_id = ${pieces.id} and o.status = 'paid' limit 1)`,
    }).from(inquiries).innerJoin(pieces, eq(pieces.id, inquiries.pieceId)).innerJoin(channels, eq(channels.id, pieces.channelId)).innerJoin(user, eq(user.id, channels.curatorId))
      .orderBy(desc(inquiries.createdAt)).limit(100);
    res.json({ inquiries: rows.map((q) => ({ ...q, imageUrl: thumbOf(q.imageUrl), link: q.token ? `${BASE_URL}/buy/${q.token}` : null })) });
  });

  // Send (or send again) the private purchase link. The piece is held for this buyer for 48 hours.
  r.post("/api/admin/inquiries/:id/invite", async (req, res) => {
    const u = await isAdminReq(req);
    if (!u) return void res.status(403).json({ error: "Admins only" });
    const [q] = await db.select().from(inquiries).where(eq(inquiries.id, req.params.id));
    if (!q) return void res.status(404).json({ error: "Inquiry not found" });
    if (q.status === "paid") return void res.status(409).json({ error: "This buyer has already paid." });
    const p = await loadBuyable(q.pieceId);
    const why = cantBuy(p);
    if (why) return void res.status(409).json({ error: why });
    const until = new Date(Math.ceil((Date.now() + HOLD_HOURS * 3600e3) / 3600e3) * 3600e3); // on the hour: "Saturday at 7 pm"
    const ownHold = q.status === "invited" && !!q.heldUntil && q.heldUntil > new Date();
    const held = await db.update(pieces).set({ reservedUntil: until })
      .where(and(eq(pieces.id, q.pieceId), eq(pieces.status, "available"), ownHold ? sql`true` : sql`(${pieces.reservedUntil} is null or ${pieces.reservedUntil} < now())`))
      .returning({ id: pieces.id });
    if (!held.length) return void res.status(409).json({ error: "This piece is on hold for another buyer right now." });
    const token = q.token ?? randomBytes(24).toString("base64url");
    await db.update(inquiries).set({ status: "invited", token, heldUntil: until, invitedAt: new Date() }).where(eq(inquiries.id, q.id));
    const link = `${BASE_URL}/buy/${token}`;
    const total = p!.priceCents! + p!.shippingCents;
    const first = q.name.split(/\s+/)[0];
    try {
      await sendMail(q.email, `An invitation to purchase: ${p!.title}`, emailShell({
        preview: `${p!.title} is held for you until ${whenText(until)}.`, heading: "An invitation to purchase", sub: p!.title,
        body: para(`${esc(first)}, thank you for asking about the ${esc(p!.title)}. It's yours if you'd like it.`)
          + `<img src="${esc(absUrl(thumbOf(p!.imageUrl)))}" width="240" alt="${esc(p!.title)}" style="display:block;width:240px;max-width:100%;margin:4px 0 20px;background:#e9e4d8">`
          + summary([["Piece", `${p!.title} · ${p!.channelTitle}`], ["Price", money(p!.priceCents!)], ["Shipping", p!.shippingCents ? money(p!.shippingCents) : "Free"], ["Total", money(total)]], true)
          + para(`I'm holding it for you until <b>${esc(whenText(until))}</b>. This link is yours alone.`)
          + button("Complete purchase", link)
          + para(`${esc(signer(u.name))}<br><span style="color:#7b775f;font-size:14px">Curators Row</span>`),
        footer: "Every piece on Curators Row is offered by invitation. Questions? Reply to this email.",
      }), { replyTo: u.email });
    } catch (e) {
      console.error("[inquiries] invitation email failed:", (e as Error).message);
      return void res.json({ ok: true, link, heldUntil: until, mailed: false });
    }
    res.json({ ok: true, link, heldUntil: until, mailed: true });
  });

  // Decline an inquiry, optionally with a short personal note to the buyer (no reason given, so it fits every case).
  r.post("/api/admin/inquiries/:id/decline", async (req, res) => {
    const u = await isAdminReq(req);
    if (!u) return void res.status(403).json({ error: "Admins only" });
    const [q] = await db.update(inquiries).set({ status: "declined", heldUntil: null })
      .where(and(eq(inquiries.id, req.params.id), inArray(inquiries.status, ["new", "invited"]))).returning();
    if (!q) return void res.status(409).json({ error: "Only new or invited inquiries can be declined." });
    // Release this buyer's hold so the piece can go to someone else.
    if (q.token) await db.update(pieces).set({ reservedUntil: null }).where(and(eq(pieces.id, q.pieceId), eq(pieces.status, "available")));
    if (req.body?.note !== true) return void res.json({ ok: true, mailed: false });
    try {
      const [p] = await db.select({ title: pieces.title }).from(pieces).where(eq(pieces.id, q.pieceId));
      const title = p?.title ?? "piece";
      await sendMail(q.email, `About your inquiry: ${title}`, emailShell({
        preview: `About your inquiry for the ${title}`, heading: "About your inquiry", sub: title,
        body: para(`${esc(q.name.split(/\s+/)[0])}, thank you for asking about the ${esc(title)}. It isn't available, and I didn't want to leave you waiting.`)
          + para("I'm grateful you reached out.")
          + para(`${esc(signer(u.name))}<br><span style="color:#7b775f;font-size:14px">Curators Row</span>`),
        footer: "Every piece on Curators Row is offered by invitation. Questions? Reply to this email.",
      }), { replyTo: u.email });
    } catch (e) {
      console.error("[inquiries] decline note failed:", (e as Error).message);
      return void res.json({ ok: true, mailed: false, mailFailed: true });
    }
    res.json({ ok: true, mailed: true });
  });

  // The buyer's private page: the piece, the total, how long it is held, and the button to pay.
  r.get("/buy/:token", async (req, res) => {
    const [q] = await db.select().from(inquiries).where(eq(inquiries.token, req.params.token));
    const p = q ? await loadBuyable(q.pieceId) : null;
    const msg = (t: string, body: string) => res.send(page(`${t} — Curators Row`, `<div class="msg"><h1>${t}</h1><p>${body}</p></div>`));
    if (!q || !p) return void msg("Invitation not found", "This link isn't valid. Reply to your invitation email and we'll help.");
    if (q.status === "paid") return void msg("It's yours", `Thank you. Your receipt is in your email, and ${esc(p.curatorName)} will ship ${esc(p.title)} to you.`);
    if (p.status === "sold") return void msg("This piece has sold", `Follow <a href="/c/${esc(p.channelSlug)}">${esc(p.channelTitle)}</a> to hear about new pieces.`);
    if (q.status !== "invited" || !q.heldUntil || q.heldUntil < new Date())
      return void msg("This invitation has ended", `Reply to your invitation email if you'd still like ${esc(p.title)}, and we'll see if it's available.`);
    const total = p.priceCents! + p.shippingCents;
    const specs = [["Price", money(p.priceCents!)], ["Shipping", p.shippingCents ? money(p.shippingCents) : "Free"], ["Total", money(total)], ["Curator", p.curatorName]]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("");
    res.send(page(`${p.title} — Your invitation`, `
      <div class="split">
        <div class="figure"><img src="${esc(p.imageUrl)}" alt="${esc(p.title)}"></div>
        <div class="info">
          <p class="crumb">An invitation for ${esc(q.name)}</p>
          <h1 class="display">${esc(p.title)}</h1>
          <dl class="specs">${specs}</dl>
          <p class="desc">Held for you until <b>${esc(whenText(q.heldUntil))}</b>.</p>
          <div class="buy"><div class="buy-row"><button id="payBtn" type="button">Complete purchase</button></div><p id="payOut"></p>
          <p class="fine">Ships from the curator. Read the <a href="/fine-print#refunds">refund policy</a>.</p></div>
        </div>
      </div><div style="height:64px"></div>
      <script>
      const payBtn = document.getElementById('payBtn');
      payBtn.addEventListener('click', async () => {
        const out = document.getElementById('payOut'); payBtn.disabled = true; out.textContent = 'Taking you to checkout…';
        try {
          const r = await fetch(location.pathname.replace('/buy/', '/api/buy/'), { method: 'POST' });
          const j = await r.json().catch(() => ({}));
          if (!r.ok || !j.url) throw new Error(j.error || 'Could not start checkout');
          location.href = j.url;
        } catch (err) { out.textContent = err.message; payBtn.disabled = false; }
      });
      </script>`));
  });

  // Buyer -> Stripe Checkout, only through their invitation. The curator gets the payout; we keep the fee.
  r.post("/api/buy/:token", async (req, res) => {
    if (!stripeReady) return void res.status(503).json({ error: "Checkout isn't switched on yet." });
    const [q] = await db.select().from(inquiries).where(eq(inquiries.token, req.params.token));
    if (!q || q.status !== "invited" || !q.heldUntil || q.heldUntil < new Date())
      return void res.status(409).json({ error: "This invitation has ended. Reply to your invitation email and we'll help." });
    const p = await loadBuyable(q.pieceId);
    const why = cantBuy(p);
    if (why) return void res.status(409).json({ error: why });
    // One open checkout per piece: close any earlier one (a second tab, or a return after cancelling).
    const open = await db.select({ id: orders.id, sid: orders.stripeSessionId }).from(orders).where(and(eq(orders.pieceId, p!.id), eq(orders.status, "pending")));
    for (const o of open) {
      try { await stripe.checkout.sessions.expire(o.sid); } catch { /* already expired or finished */ }
      await db.update(orders).set({ status: "expired" }).where(and(eq(orders.id, o.id), eq(orders.status, "pending")));
    }
    const total = p!.priceCents! + p!.shippingCents;
    try {
      const s = await stripe.checkout.sessions.create({
        mode: "payment",
        customer_email: q.email,
        line_items: [
          { quantity: 1, price_data: { currency: "usd", unit_amount: p!.priceCents!, product_data: { name: p!.title } } },
          ...(p!.shippingCents > 0 ? [{ quantity: 1, price_data: { currency: "usd", unit_amount: p!.shippingCents, product_data: { name: "Shipping" } } }] : []),
        ],
        shipping_address_collection: { allowed_countries: ["US"] },
        payment_intent_data: { application_fee_amount: feeFor(p!.priceCents!), transfer_data: { destination: p!.acct! }, metadata: { pieceId: p!.id, inquiryId: q.id } },
        metadata: { pieceId: p!.id, inquiryId: q.id },
        expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
        success_url: `${BASE_URL}/p/${p!.id}?paid=1`,
        cancel_url: `${BASE_URL}/buy/${q.token}`,
      });
      await db.insert(orders).values({
        id: randomUUID(), pieceId: p!.id, curatorId: p!.curatorId, pieceTitle: p!.title,
        itemCents: p!.priceCents!, shippingCents: p!.shippingCents, feeCents: feeFor(p!.priceCents!), stripeSessionId: s.id,
      });
      res.json({ url: s.url });
    } catch (e) {
      console.error("[stripe] checkout failed:", (e as Error).message);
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
      // An invited buyer's hold outlives a closed checkout: they can try again until it ends.
      if (o) await db.update(pieces).set({ reservedUntil: null }).where(and(eq(pieces.id, o.pieceId), eq(pieces.status, "available"),
        sql`not exists (select 1 from ${inquiries} q where q.piece_id = ${pieces.id} and q.status = 'invited' and q.held_until > now())`));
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
  const inquiryId = s.metadata?.inquiryId;
  if (inquiryId) await db.update(inquiries).set({ status: "paid", heldUntil: null }).where(eq(inquiries.id, String(inquiryId)));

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
        + `<p style="margin:0 0 6px;font-size:14px;letter-spacing:.12em;text-transform:uppercase;color:#7b775f">Ship to</p>`
        + `<p style="margin:0 0 18px;font-size:16px;line-height:1.5;color:#2b2a1e">${esc(shipTo ?? "(no address given)").replace(/\n/g, "<br>")}</p>`
        + para(`Buyer: ${esc(buyer ?? "")}. Reply to this email to reach them.`)
        + para(`Need a shipper? For local pieces, <a href="https://lugg.com" style="color:inherit">Lugg</a> picks up and delivers across Dallas–Fort Worth. For larger or fragile pieces, we work with The Art of Moving for furniture and JV Chandelier Services for chandeliers and lighting. Email <a href="mailto:${esc(SUPPORT)}" style="color:inherit">${esc(SUPPORT)}</a> and we'll connect you.`)
        + para("Once it's on its way, mark it shipped on your Orders page. The buyer gets an email with the tracking number.")
        + button("Open Orders", `${BASE_URL}/orders`),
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
