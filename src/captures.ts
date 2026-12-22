import { randomUUID } from "node:crypto";
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db/index.js";
import { captures, channels, inquiries, pieces } from "./db/schema.js";
import { deletePhoto, savePhoto, storageReady, thumbOf } from "./storage.js";
import { CLIENT_JS, page } from "./views.js";

// The capture inbox: shoot now, write later. A photo lands here with nothing else, private to its curator.
// Adding a title turns it into a find in a channel; until then it exists nowhere public.
type U = { id: string; email: string };

const text = (max: number) => z.string().trim().max(max);
const words = { title: text(200), note: text(2000), sourceName: text(120) };

export function capturesRouter(getUser: (req: Request) => Promise<U | null>, isAdmin: (email: string) => boolean, signin: (req: Request, next: string) => string) {
  const r = Router();
  const need = async (req: Request, res: Response, next: NextFunction) => {
    const u = await getUser(req);
    if (!u) return void res.status(401).json({ error: "Not signed in" });
    res.locals.user = u;
    next();
  };
  const mine = (id: string, u: U) => and(eq(captures.id, id), eq(captures.curatorId, u.id));

  r.get("/api/captures", need, async (_req, res) => {
    const u: U = res.locals.user;
    const rows = await db.select().from(captures).where(eq(captures.curatorId, u.id)).orderBy(desc(captures.createdAt));
    const chs = await db.select({ id: channels.id, title: channels.title, slug: channels.slug }).from(channels)
      .where(and(eq(channels.curatorId, u.id), eq(channels.kind, "pieces"))).orderBy(desc(channels.createdAt));
    res.json({ captures: rows.map((c) => ({ ...c, thumb: thumbOf(c.imageUrl) })), channels: chs, storageReady });
  });

  // The photo is kept whole: no background removal, since the room is part of the find.
  r.post("/api/captures", need, express.raw({ type: ["image/*", "application/octet-stream"], limit: "25mb" }), async (req, res) => {
    if (!storageReady) return void res.status(503).json({ error: "Photo storage isn't set up yet" });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return void res.status(400).json({ error: "No photo received" });
    let imageUrl: string;
    try { imageUrl = await savePhoto(req.body); }
    catch (e) { console.error("[captures] photo failed:", (e as Error).message); return void res.status(400).json({ error: "That photo couldn't be saved. Try it again." }); }
    const [row] = await db.insert(captures).values({ id: randomUUID(), curatorId: res.locals.user.id, imageUrl }).returning();
    res.status(201).json({ ...row, thumb: thumbOf(row.imageUrl) });
  });

  // Words are saved as they're written, so a find started on the phone can be finished anywhere.
  r.patch("/api/captures/:id", need, async (req, res) => {
    const b = z.object({ title: words.title.optional(), note: words.note.optional(), sourceName: words.sourceName.optional() }).parse(req.body);
    if (!Object.keys(b).length) return void res.status(400).json({ error: "Nothing to change" });
    const [row] = await db.update(captures).set(b).where(mine(String(req.params.id), res.locals.user)).returning({ id: captures.id });
    if (!row) return void res.status(404).json({ error: "This photo is no longer in your inbox." });
    res.json({ saved: true });
  });

  r.post("/api/captures/:id/add", need, async (req, res) => {
    const u: U = res.locals.user;
    const b = z.object({ title: words.title, note: words.note, sourceName: words.sourceName, channelId: z.string() }).parse(req.body);
    if (!b.title) return void res.status(400).json({ error: "Give it a title first." });
    const [ch] = await db.select().from(channels).where(and(eq(channels.id, b.channelId), eq(channels.curatorId, u.id), eq(channels.kind, "pieces")));
    if (!ch) return void res.status(404).json({ error: "Channel not found" });
    const approval = isAdmin(u.email) ? "approved" as const : "pending" as const;
    const piece = await db.transaction(async (tx) => {
      // Taking the photo out of the inbox first means a double tap can't add it twice.
      const [c] = await tx.delete(captures).where(mine(String(req.params.id), u)).returning();
      if (!c) return null;
      const [p] = await tx.insert(pieces).values({
        id: randomUUID(), channelId: ch.id, kind: "find", title: b.title, description: b.note || null,
        sourceName: b.sourceName || null, imageUrl: c.imageUrl, approval,
      }).returning({ id: pieces.id });
      return p;
    });
    if (!piece) return void res.status(404).json({ error: "This photo is no longer in your inbox." });
    res.status(201).json({ pieceId: piece.id, approval, channel: { title: ch.title, slug: ch.slug } });
  });

  r.delete("/api/captures/:id", need, async (req, res) => {
    const [gone] = await db.delete(captures).where(mine(String(req.params.id), res.locals.user)).returning();
    if (!gone) return void res.status(404).json({ error: "This photo is no longer in your inbox." });
    await deletePhoto(gone.imageUrl);
    res.json({ deleted: true });
  });

  // Undo, or change the words later: a find goes back to the inbox with everything written so far.
  r.post("/api/pieces/:id/to-inbox", need, async (req, res) => {
    const u: U = res.locals.user, id = String(req.params.id);
    const [p] = await db.select({ id: pieces.id }).from(pieces).innerJoin(channels, eq(channels.id, pieces.channelId))
      .where(and(eq(pieces.id, id), eq(pieces.kind, "find"), eq(channels.curatorId, u.id)));
    if (!p) return void res.status(404).json({ error: "Find not found" });
    const back = await db.transaction(async (tx) => {
      const [gone] = await tx.delete(pieces)
        .where(and(eq(pieces.id, id), sql`not exists (select 1 from ${inquiries} q where q.piece_id = ${pieces.id})`)).returning();
      if (!gone) return null;
      const [c] = await tx.insert(captures).values({
        id: randomUUID(), curatorId: u.id, imageUrl: gone.imageUrl, title: gone.title, note: gone.description ?? "", sourceName: gone.sourceName ?? "",
      }).returning();
      return c;
    });
    if (!back) return void res.status(409).json({ error: "Someone has asked about this find, so it stays where it is." });
    res.json({ ...back, thumb: thumbOf(back.imageUrl) });
  });

  r.get("/inbox", async (req, res) => {
    const u = await getUser(req);
    if (!u) return void res.redirect(signin(req, "/inbox"));
    res.send(page("Inbox — Curators Row", inboxPage));
  });

  return r;
}

const inboxPage = `
  <style>
    .cap-bar{position:sticky;bottom:0;z-index:20;background:var(--bg);border-top:1px solid var(--line);padding:12px 0 max(16px,env(safe-area-inset-bottom));display:flex;align-items:center;gap:20px}
    .cap-bar label{cursor:pointer}.cap-bar .shoot{flex:1;max-width:440px;min-height:52px;display:flex;align-items:center;justify-content:center;gap:10px;background:var(--ink);color:#f7f5ea;font-size:16px}
    .cap-bar .shoot:hover{background:#3d3c2e}.cap-bar svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.6}
    .cap-bar .lib{font-size:14px;color:var(--olive-d);text-decoration:underline;text-underline-offset:3px;min-height:44px;display:flex;align-items:center}
    .cap-bar label:has(:focus-visible){outline:2px solid var(--olive);outline-offset:2px}.cap-bar[hidden]{display:none}.caps:empty+.cap-bar{border-top:0}
    .caps{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,400px),1fr));column-gap:40px}
    .cap{padding:18px 0;border-bottom:1px solid var(--line);display:grid;grid-template-columns:108px minmax(0,1fr);gap:12px 14px;align-content:start}
    .cap img{width:108px;height:144px;object-fit:cover;display:block;background:var(--mat)}
    .cap input,.cap select,.cap textarea{width:100%;font-size:16px;min-height:44px}.cap textarea{min-height:0;height:90px;resize:none;display:block}
    .cap .w{display:flex;flex-direction:column;gap:10px}.cap .row{grid-column:1/-1;display:flex;gap:10px}.cap .row>*{flex:1;min-width:0}
    .cap .row button{min-height:44px}.cap .row .no{flex:0 0 104px}.cap .out{grid-column:1/-1;margin:0}.cap .out:empty{display:none}
    .cap.done{display:flex;align-items:center;gap:14px}.cap.done img{width:60px;height:80px}.cap.done p{flex:1;color:var(--ink);margin:0}.cap.done button{min-height:44px}
    .cap.wait img{opacity:.55}.cap.wait p{align-self:center;margin:0}
  </style>
  <header><div><h1>Inbox</h1><p id="count" aria-live="polite"></p></div></header>
  <div class="caps" id="caps"></div>
  <div class="cap-bar" id="bar" hidden>
    <label class="shoot"><input class="sr" type="file" accept="image/*" capture="environment" id="shoot"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/></svg>Take a photo</label>
    <label class="lib"><input class="sr" type="file" accept="image/*" multiple id="lib">From your photos</label>
  </div>
  <script>
  ${CLIENT_JS}
  const root = document.getElementById('caps'), LAST = 'cr-last-channel';
  let CH = [];
  async function call(method, url, body, type) {
    const r = await fetch(url, { method, headers: { 'Content-Type': type || 'application/json' }, body: type ? body : body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'That didn’t work. Try again.');
    return j;
  }
  const last = () => { try { return localStorage.getItem(LAST); } catch { return null; } };
  const count = () => {
    const n = root.querySelectorAll('.cap:not(.done):not(.wait)').length;
    document.getElementById('count').textContent = n ? n + (n === 1 ? ' photo' : ' photos') + ' waiting for your words.' : 'Take a photo now. Write about it when you’re ready.';
  };

  function card(c) {
    const box = h('div', { class: 'cap' }), out = h('p', { class: 'out', role: 'status' });
    const title = h('input', { placeholder: 'Title', 'aria-label': 'Title', maxlength: '200', autocapitalize: 'sentences' });
    const note = h('textarea', { placeholder: 'Why did you stop for it?', 'aria-label': 'Why did you stop for it?', maxlength: '2000' });
    const where = h('input', { placeholder: 'Where (optional)', 'aria-label': 'Where you saw it, optional', maxlength: '120' });
    title.value = c.title || ''; note.value = c.note || ''; where.value = c.sourceName || '';
    // Saves run one at a time, and adding waits for them, so a late save can't trip over the add.
    let saving = Promise.resolve();
    const keep = () => { saving = saving.then(() => call('PATCH', '/api/captures/' + c.id, { title: title.value, note: note.value, sourceName: where.value })).then(() => { out.textContent = ''; }, (e) => { out.textContent = 'Your words aren’t saved yet: ' + e.message; }); return saving; };
    let t; const soon = () => { clearTimeout(t); t = setTimeout(keep, 700); };
    for (const el of [title, note, where]) { el.addEventListener('input', soon); el.addEventListener('blur', () => { if (t) { clearTimeout(t); t = null; keep(); } }); }
    const pick = h('select', { 'aria-label': 'Channel' }, ...CH.map((x) => h('option', { value: x.id }, x.title)));
    if (CH.some((x) => x.id === last())) pick.value = last();
    const add = h('button', { type: 'button' }), no = h('button', { type: 'button', class: 'ghost no' }, 'Let it go');
    const name = () => { const x = CH.find((y) => y.id === pick.value); add.textContent = x ? 'Add to ' + x.title : 'Add'; };
    pick.addEventListener('change', name); name();
    add.addEventListener('click', async () => {
      if (!title.value.trim()) { out.textContent = 'Give it a title first.'; title.focus(); return; }
      clearTimeout(t); t = null; add.disabled = no.disabled = true; out.textContent = '';
      try {
        await saving;
        const j = await call('POST', '/api/captures/' + c.id + '/add', { title: title.value, note: note.value, sourceName: where.value, channelId: pick.value });
        try { localStorage.setItem(LAST, pick.value); } catch {}
        const undo = h('button', { type: 'button', class: 'ghost', onclick: async () => {
          undo.disabled = true;
          try { done.replaceWith(card(await call('POST', '/api/pieces/' + j.pieceId + '/to-inbox'))); count(); }
          catch (e) { done.querySelector('p').textContent = e.message; undo.remove(); }
        } }, 'Undo');
        const done = h('div', { class: 'cap done' }, h('img', { src: c.thumb, alt: '' }),
          h('p', { role: 'status' }, j.approval === 'approved' ? 'Now in ' : 'Sent for approval, for ', h('a', { href: j.approval === 'approved' ? '/c/' + j.channel.slug : '/p/' + j.pieceId }, j.channel.title)), undo);
        box.replaceWith(done); count();
      } catch (e) { out.textContent = e.message; add.disabled = no.disabled = false; }
    });
    no.addEventListener('click', async () => {
      if (!confirm('Let this one go? The photo is deleted from Curators Row.')) return;
      clearTimeout(t); t = null; no.disabled = add.disabled = true;
      try { await saving; await call('DELETE', '/api/captures/' + c.id); box.remove(); count(); }
      catch (e) { out.textContent = e.message; no.disabled = add.disabled = false; }
    });
    box.append(h('img', { src: c.thumb, alt: '' }), h('div', { class: 'w' }, title, note), h('div', { class: 'row' }, where, CH.length ? pick : ''),
      CH.length ? h('div', { class: 'row' }, add, no) : h('div', { class: 'row' }, h('p', {}, 'Make a channel in ', h('a', { href: '/me' }, 'Studio'), ' first, then add this to it.'), no), out);
    return box;
  }

  // Each photo shows up at once and saves in the background, so the next one can be taken right away.
  function send(photo) {
    const local = URL.createObjectURL(photo);
    const msg = h('p', {}, 'Saving…'), box = h('div', { class: 'cap wait' }, h('img', { src: local, alt: '' }), msg);
    root.prepend(box);
    const go = async () => {
      msg.textContent = 'Saving…';
      try { box.replaceWith(card(await call('POST', '/api/captures', photo, photo.type || 'application/octet-stream'))); URL.revokeObjectURL(local); count(); }
      catch (e) { msg.replaceChildren('Not saved. ' + e.message + ' ', h('button', { type: 'button', class: 'ghost', onclick: () => { queue = queue.then(go); } }, 'Try again')); }
    };
    return go;
  }
  let queue = Promise.resolve();
  for (const id of ['shoot', 'lib']) document.getElementById(id).addEventListener('change', (e) => {
    for (const photo of [...e.target.files]) { const go = send(photo); queue = queue.then(go); }
    e.target.value = '';
  });
  window.addEventListener('beforeunload', (e) => { if (root.querySelector('.cap.wait')) e.preventDefault(); });

  (async () => {
    try {
      const j = await call('GET', '/api/captures'); CH = j.channels;
      document.getElementById('bar').hidden = !j.storageReady;
      root.append(...j.captures.map(card)); count();
      if (!j.storageReady) document.getElementById('count').textContent = 'Photo storage isn’t set up yet.';
    } catch (e) { document.getElementById('count').textContent = e.message; }
  })();
  </script>`;
