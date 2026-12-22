import { randomUUID } from "node:crypto";
import express, { Router, type Request, type Response, type NextFunction } from "express";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db/index.js";
import { people } from "./db/schema.js";
import { IMG_PATH, deletePhoto, savePhoto, storageReady, thumbOf } from "./storage.js";
import { CLIENT_JS, ICON, esc, page } from "./views.js";

// People: who we work with and recommend, by what they do. Signed-in curators can look anyone up;
// only admins add, edit or remove. What they do isn't printed: it groups
// the list, answers the search box, and is the heading screen readers hear.
const HELLO = "hello@curatorsrow.com";
type Person = typeof people.$inferSelect;
type Who = { email: string } | null;

const optional = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);
const Body = z.object({
  name: z.string().trim().min(1, "Add a name").max(120),
  kind: z.string().trim().min(1, "Add what they do").max(60),
  note: optional(300),
  // "lugg.com" is fine; only web addresses are allowed, since this becomes a link.
  website: optional(300).transform((v) => (v && !/^[a-z][a-z0-9+.-]*:/i.test(v) ? `https://${v}` : v))
    .refine((v) => !v || (/^https?:\/\//i.test(v) && URL.canParse(v)), "That website doesn't look right"),
  email: optional(200).refine((v) => !v || z.email().safeParse(v).success, "That email doesn't look right"),
  phone: optional(40),
  photo: z.string().regex(IMG_PATH).nullable().optional(), // left out: unchanged; null: removed
});

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

const row = (p: Person, admin: boolean) => {
  const links = [
    p.website ? `<a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.website.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, ""))}</a>` : "",
    p.email ? `<a href="mailto:${esc(p.email)}">${esc(p.email)}</a>` : "",
    p.phone ? `<a href="tel:${esc(p.phone.replace(/[^0-9+]/g, ""))}">${esc(p.phone)}</a>` : "",
  ].filter(Boolean);
  return `<li class="who" data-id="${esc(p.id)}">${p.photo ? `<img class="who-ph" src="${esc(thumbOf(p.photo))}" alt="" loading="lazy">` : `<span class="who-ph"></span>`}<div class="who-in"><h3>${esc(p.name)}</h3>${p.note ? `<p>${esc(p.note)}</p>` : ""}${links.length ? `<div class="who-links">${links.join("")}</div>` : ""}</div>
    ${admin ? `<div class="acts"><button type="button" class="ib soft" data-edit aria-label="Edit ${esc(p.name)}" title="Edit ${esc(p.name)}">${ICON.pencil}</button><button type="button" class="ib soft" data-del aria-label="Remove ${esc(p.name)}" title="Remove ${esc(p.name)}">${ICON.trash}</button></div>` : ""}</li>`;
};

const peoplePage = (list: Person[], admin: boolean) => {
  const groups = new Map<string, Person[]>(); // "shipping" and "Shipping" sit together
  for (const p of list) { const k = p.kind.toLowerCase(); groups.set(k, [...(groups.get(k) ?? []), p]); }
  const sorted = [...groups.values()].sort((a, b) => a[0].kind.localeCompare(b[0].kind));
  return `
  <header><div><h1>People</h1><p>Who we work with, and who we recommend.</p></div></header>
  <style>
    .ppl-find{padding:22px 0}.ppl-find input{width:100%;max-width:440px}
    .ppl-g{position:relative;border-top:1px solid var(--line);scroll-margin-top:80px}.ppl-g[hidden],.who[hidden]{display:none}
    .ppl-g h2{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
    .ppl-g ul{list-style:none;margin:0;padding:0}
    .who{display:flex;gap:18px;align-items:flex-start;padding:18px 0}.who+.who{border-top:1px solid var(--line)}
    .who-ph{flex:none;display:block;width:88px;height:88px;object-fit:cover;background:var(--mat)}.who-pick{display:flex;gap:18px;align-items:center}form.stack .who-pick .photo-pick{align-self:center}.who-pick .photo-pick[hidden]{display:none}
    .who-in{flex:1;min-width:0}.who h3{font-size:16px;font-weight:400;margin:0;line-height:24px}.who p{font-size:16px;margin:2px 0 0}
    .who-links{display:flex;flex-wrap:wrap;gap:4px 18px;margin-top:6px;font-size:14px;overflow-wrap:anywhere}
    .who .acts{flex:none}.who form{flex:1}
    .ppl-add{border-top:1px solid var(--line);padding:14px 0 30px}.ppl-add form{margin-top:8px}
    @media(max-width:600px){.who{gap:14px}.who-ph{width:64px;height:64px}}
  </style>
  <div class="ppl-find"><input type="search" id="find" placeholder="Look up a name or a service" aria-label="Look up a name or a service"></div>
  ${sorted.map((g) => `<section class="ppl-g" id="${esc(slug(g[0].kind))}"><h2>${esc(g[0].kind)}</h2><ul>${g.map((p) => row(p, admin)).join("")}</ul></section>`).join("")}
  <p id="none" role="status"${list.length ? " hidden" : ""}>${list.length ? `No one by that yet. Email <a href="mailto:${HELLO}">${HELLO}</a> and we'll help you find someone.` : "No one here yet."}</p>
  ${admin ? `<details class="ppl-add"><summary>+ Add someone</summary><div id="addSlot"></div></details>` : ""}
  <script>
  (() => {
    const find = document.getElementById('find'), none = document.getElementById('none');
    find.addEventListener('input', () => {
      const words = find.value.toLowerCase().split(/\\s+/).filter(Boolean); let any = false;
      document.querySelectorAll('.ppl-g').forEach((g) => {
        const kind = g.querySelector('h2').textContent.toLowerCase(); let shown = false;
        g.querySelectorAll('.who').forEach((w) => {
          const text = kind + ' ' + w.querySelector('.who-in').textContent.toLowerCase();
          w.hidden = !words.every((x) => text.includes(x)); if (!w.hidden) shown = true;
        });
        g.hidden = !shown; if (shown) any = true;
      });
      none.hidden = any;
    });
  })();
  </script>
  ${admin ? `<script>
  (() => {
    ${CLIENT_JS}
    const STORAGE = ${storageReady};
    const ALL = ${JSON.stringify(list).replace(/</g, "\\u003c")};
    const call = async (method, url, body) => {
      const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'That didn’t work. Try again.');
    };
    const kinds = h('datalist', { id: 'kinds' }, [...new Set(ALL.map((p) => p.kind))].map((k) => h('option', { value: k }))); document.body.append(kinds);
    // One form for adding (no person) and editing.
    const form = (p, cancel) => {
      const out = h('p', { role: 'status' }), btn = h('button', {}, p ? 'Save' : 'Add');
      const field = (name, placeholder, more) => h('input', { name, placeholder, 'aria-label': placeholder, value: (p && p[name]) || '', ...more });
      // The photo uploads on Save; until then the square only previews it.
      let file = null, photo = (p && p.photo) || null;
      const pic = h('span', { class: 'who-pick' }), input = h('input', { type: 'file', accept: 'image/*', class: 'sr', onchange: () => { if (input.files[0]) { file = input.files[0]; draw(); } } });
      const word = h('span', {}), pick = h('label', { class: 'photo-pick' }, input, word);
      const drop = h('a', { href: '#', class: 'photo-pick', onclick: (e) => { e.preventDefault(); file = photo = null; input.value = ''; draw(); } }, 'Remove photo');
      const draw = () => {
        const src = file ? URL.createObjectURL(file) : photo && thumb(photo);
        word.textContent = src ? 'Change photo' : 'Add a photo or logo'; drop.hidden = !src;
        pic.replaceChildren(src ? h('img', { class: 'who-ph', src, alt: '' }) : h('span', { class: 'who-ph' }), pick, drop);
      };
      draw();
      const f = h('form', { class: 'stack', onsubmit: async (e) => {
        e.preventDefault(); btn.disabled = true; out.textContent = '';
        try {
          if (file) {
            out.textContent = 'Saving the photo…';
            const r = await fetch('/api/people/photo', { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
            const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'That photo didn’t upload. Try again.');
            photo = j.photo; file = null;
          }
          await call(p ? 'PATCH' : 'POST', '/api/people' + (p ? '/' + p.id : ''), { ...Object.fromEntries(new FormData(f)), photo }); location.reload();
        }
        catch (err) { out.textContent = err.message; btn.disabled = false; }
      } },
        STORAGE ? pic : null,
        field('name', 'Name', { required: '', maxlength: '120' }),
        field('kind', 'What they do, e.g. Shipping', { required: '', maxlength: '60', list: 'kinds' }),
        field('note', 'When to call them (optional)', { maxlength: '300' }),
        field('website', 'Website (optional)', { maxlength: '300', inputmode: 'url', autocapitalize: 'off' }),
        field('email', 'Email (optional)', { type: 'email', maxlength: '200' }),
        field('phone', 'Phone (optional)', { type: 'tel', maxlength: '40' }),
        cancel ? h('div', { class: 'acts left' }, btn, h('button', { type: 'button', class: 'ghost', onclick: cancel }, 'Cancel')) : btn, out);
      return f;
    };
    document.getElementById('addSlot').append(form(null));
    document.querySelectorAll('.who').forEach((w) => {
      const p = ALL.find((x) => x.id === w.dataset.id), kids = [...w.childNodes];
      w.querySelector('[data-edit]').addEventListener('click', () => {
        const box = h('div', { class: 'who-in', style: 'flex:1' }, form(p, () => w.replaceChildren(...kids)));
        w.replaceChildren(box); box.querySelector('input').focus();
      });
      w.querySelector('[data-del]').addEventListener('click', async () => {
        if (!confirm('Remove ' + p.name + ' from People?')) return;
        try { await call('DELETE', '/api/people/' + p.id); location.reload(); } catch (err) { alert(err.message); }
      });
    });
  })();
  </script>` : ""}`;
};

export function peopleRouter(getUser: (req: Request) => Promise<Who>, isAdmin: (email: string) => boolean) {
  const r = Router();
  const needAdmin = async (req: Request, res: Response, next: NextFunction) => {
    const u = await getUser(req);
    if (!u || !isAdmin(u.email)) return void res.status(403).json({ error: "Admins only" });
    next();
  };
  // Zod's first message is enough for a six-field form.
  const read = (req: Request, res: Response) => {
    const b = Body.safeParse(req.body ?? {});
    if (!b.success) { res.status(400).json({ error: b.error.issues[0].message }); return null; }
    return b.data;
  };

  r.get("/people", async (req, res) => {
    const u = await getUser(req);
    if (!u) return void res.redirect(`/signin?next=${encodeURIComponent("/people")}`);
    const list = await db.select().from(people).orderBy(asc(people.createdAt));
    res.send(page("People — Curators Row", peoplePage(list, isAdmin(u.email))));
  });
  // Stored first, then saved onto the person with the rest of the form.
  r.post("/api/people/photo", needAdmin, express.raw({ type: ["image/*", "application/octet-stream"], limit: "25mb" }), async (req, res) => {
    if (!storageReady) return void res.status(503).json({ error: "Photo storage isn't set up yet" });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return void res.status(400).json({ error: "No photo received" });
    try { res.status(201).json({ photo: await savePhoto(req.body) }); }
    catch { res.status(400).json({ error: "That file isn't a photo we can read. Try a JPG or PNG." }); }
  });
  r.post("/api/people", needAdmin, async (req, res) => {
    const b = read(req, res); if (!b) return;
    const id = randomUUID();
    await db.insert(people).values({ id, ...b });
    res.status(201).json({ id });
  });
  r.patch("/api/people/:id", needAdmin, async (req, res) => {
    const b = read(req, res); if (!b) return;
    const [old] = await db.select({ photo: people.photo }).from(people).where(eq(people.id, String(req.params.id)));
    const done = await db.update(people).set(b).where(eq(people.id, String(req.params.id))).returning({ id: people.id });
    if (!done.length) return void res.status(404).json({ error: "They're no longer in People" });
    if (old?.photo && b.photo !== undefined && b.photo !== old.photo) await deletePhoto(old.photo);
    res.json({ ok: true });
  });
  r.delete("/api/people/:id", needAdmin, async (req, res) => {
    const [gone] = await db.delete(people).where(eq(people.id, String(req.params.id))).returning({ photo: people.photo });
    if (gone?.photo) await deletePhoto(gone.photo);
    res.json({ ok: true });
  });
  return r;
}
