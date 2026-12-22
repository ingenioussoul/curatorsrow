import { randomUUID } from "node:crypto";
import express, { Router, type Request, type Response, type NextFunction } from "express";
import { and, asc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db/index.js";
import { people, user } from "./db/schema.js";
import { fromNodeHeaders } from "better-auth/node";
import { auth, linkCatchers } from "./auth.js";
import { IMG_PATH, deletePhoto, savePhoto, storageReady, thumbOf } from "./storage.js";
import { CLIENT_JS, ICON, esc, page } from "./views.js";

// People: who we work with and recommend, by what they do. Signed-in curators can look anyone up;
// only admins add or remove. An admin can invite a partner to sign in and edit their own entry. What they do isn't printed: it groups
// the list, answers the search box, and is the heading screen readers hear.
const HELLO = "hello@curatorsrow.com";
type Person = typeof people.$inferSelect;
type Listed = Person & { login?: string | null; joined?: boolean | null }; // login: who can edit it; joined: they have signed in
type Who = { id: string; email: string; partner?: boolean | null } | null;

const optional = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);
const Body = z.object({
  name: z.string().trim().min(1, "Add a name").max(120),
  kind: z.string().trim().min(1, "Add what they do").max(60),
  note: optional(300),
  // "example.com" is fine; only web addresses are allowed, since this becomes a link.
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

// What a partner may change on their own entry. What they do (the group) stays with the admin, and the photo has its own route.
const Mine = Body.omit({ kind: true, photo: true });

const FORM_CSS = `.who-ph{flex:none;display:block;width:88px;height:88px;object-fit:cover;background:var(--mat)}.who-pick{display:flex;gap:18px;align-items:center}form.stack .who-pick .photo-pick{align-self:center}.who-pick .photo-pick[hidden]{display:none}form.stack .who-pick .sr{width:1px;min-height:0;padding:0;border:0}`;
// The add/edit form, shared by the admin's list and the partner's own page. The photo uploads on Save; until then
// the square only previews it. save(fields, { file, photo }): file is a new photo, photo the one kept (null: none).
const FORM_JS = `
    const STORAGE = ${storageReady};
    const send = async (method, url, body, type) => {
      const r = await fetch(url, { method, headers: { 'Content-Type': type }, body });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'That didn’t work. Try again.'); return j;
    };
    const call = (method, url, body) => send(method, url, body && JSON.stringify(body), 'application/json');
    const sendPhoto = (url, file) => send('POST', url, file, file.type || 'application/octet-stream');
    const form = (p, { kind, cancel, save }) => {
      const out = h('p', { role: 'status' }), btn = h('button', {}, p ? 'Save' : 'Add');
      const field = (name, placeholder, more) => h('input', { name, placeholder, 'aria-label': placeholder, value: (p && p[name]) || '', ...more });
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
        e.preventDefault(); btn.disabled = true; out.textContent = 'Saving…';
        try { out.textContent = (await save(Object.fromEntries(new FormData(f)), { file, photo })) || ''; } catch (err) { out.textContent = err.message; }
        btn.disabled = false;
      } },
        STORAGE ? pic : null,
        field('name', 'Name', { required: '', maxlength: '120' }),
        kind ? field('kind', 'What they do, e.g. Shipping', { required: '', maxlength: '60', list: 'kinds' }) : null,
        field('note', kind ? 'When to call them (optional)' : 'What to call you for', { maxlength: '300' }),
        field('website', 'Website (optional)', { maxlength: '300', inputmode: 'url', autocapitalize: 'off' }),
        field('email', 'Email (optional)', { type: 'email', maxlength: '200' }),
        field('phone', 'Phone (optional)', { type: 'tel', maxlength: '40' }),
        cancel ? h('div', { class: 'acts left' }, btn, h('button', { type: 'button', class: 'ghost', onclick: cancel }, 'Cancel')) : btn, out);
      return f;
    };`;

const partnerPage = (p: Person) => `
  <header><div><h1>Your profile</h1><p>What curators see when they look you up on Curators Row.</p></div></header>
  <style>${FORM_CSS}</style>
  <div class="msg" id="mine"></div>
  <script>
  (() => {
    ${CLIENT_JS}
    ${FORM_JS}
    const ME = ${JSON.stringify({ name: p.name, note: p.note, website: p.website, email: p.email, phone: p.phone, photo: p.photo }).replace(/</g, "\\u003c")};
    const draw = (said) => {
      const f = form(ME, { save: async (fields, pic) => {
        await call('PATCH', '/api/partner', fields); Object.assign(ME, fields);
        if (pic.file) ME.photo = (await sendPhoto('/api/partner/photo', pic.file)).photo;
        else if (ME.photo && !pic.photo) { await call('DELETE', '/api/partner/photo'); ME.photo = null; }
        draw('Saved. Curators see this now.');
      } });
      document.getElementById('mine').replaceChildren(f); if (said) f.querySelector('[role=status]').textContent = said;
    };
    draw();
  })();
  </script>`;

const peoplePage = (list: Listed[], admin: boolean) => {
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
    ${FORM_CSS}.who-access{margin-top:26px}.who-access form{margin-top:10px}.who-access .acts{margin-top:10px}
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
    const ALL = ${JSON.stringify(list).replace(/</g, "\\u003c")};
    const kinds = h('datalist', { id: 'kinds' }, [...new Set(ALL.map((p) => p.kind))].map((k) => h('option', { value: k }))); document.body.append(kinds);
    ${FORM_JS}
    // Adding (no person) and editing. A new photo is stored first, then saved with the rest.
    const adminForm = (p, cancel) => form(p, { kind: true, cancel, save: async (fields, pic) => {
      const photo = pic.file ? (await sendPhoto('/api/people/photo', pic.file)).photo : pic.photo;
      await call(p ? 'PATCH' : 'POST', '/api/people' + (p ? '/' + p.id : ''), { ...fields, photo }); location.reload();
    } });
    // Partner access, under the edit form: invite them, or see who has it.
    const access = (p) => {
      const out = h('p', { role: 'status' });
      const invite = async (email, phone) => {
        out.textContent = phone ? 'Making the link…' : 'Sending…';
        try {
          const j = await call('POST', '/api/people/' + p.id + '/invite', { email, via: phone ? 'text' : 'email' });
          p.login = email; p.joined = p.joined || false;
          if (phone) {
            // Same as inviting a curator: Messages opens with the note written, and it sends from your own phone.
            const note = 'Hi, it’s Christopher from Curators Row. We recommend ' + p.name + ' to our curators, and you can now keep your profile up to date yourself. Tap this on your phone and you’re in, no password: ' + j.link + ' (It works for 7 days.)';
            location.href = 'sms:' + phone + (/iPhone|iPad|Macintosh/.test(navigator.userAgent) ? '&' : '?') + 'body=' + encodeURIComponent(note);
          }
          draw(); out.textContent = phone ? 'Messages should open with the invite ready. Send it from there.' : 'Sent to ' + email + '.';
        } catch (err) { out.textContent = err.message; }
      };
      const box = h('div', { class: 'who-access' });
      const draw = () => box.replaceChildren(h('h3', {}, 'Partner access'), ...(p.login ? [
        h('p', {}, p.joined ? p.login + ' can edit this profile.' : p.login + ' is invited and hasn’t signed in yet.'),
        h('div', { class: 'acts left' },
          h('button', { type: 'button', class: 'ghost', onclick: () => invite(p.login) }, 'Email a new link'),
          h('button', { type: 'button', class: 'ghost', onclick: async () => {
            if (!confirm('Remove access for ' + p.login + '? ' + p.name + ' stays in People.')) return;
            try { await call('DELETE', '/api/people/' + p.id + '/access'); p.login = p.joined = null; draw(); out.textContent = 'Access removed.'; } catch (err) { out.textContent = err.message; }
          } }, 'Remove access'))
      ] : [
        h('p', {}, 'Invite them to keep this profile up to date themselves. They can’t open the Studio or see anyone else in People.'),
        h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); const f = new FormData(e.target); invite(String(f.get('email')).trim().toLowerCase(), String(f.get('phone')).replace(/[^0-9+]/g, '')); } },
          h('input', { name: 'phone', type: 'tel', placeholder: 'Mobile (to text the invite)', 'aria-label': 'Mobile (to text the invite)', value: p.phone || '' }),
          h('input', { name: 'email', type: 'email', required: '', placeholder: 'Email (how they sign in)', 'aria-label': 'Email (how they sign in)', value: p.email || '' }),
          h('button', {}, 'Invite'))
      ]), out);
      draw(); return box;
    };
    document.getElementById('addSlot').append(adminForm(null));
    document.querySelectorAll('.who').forEach((w) => {
      const p = ALL.find((x) => x.id === w.dataset.id), kids = [...w.childNodes];
      w.querySelector('[data-edit]').addEventListener('click', () => {
        const box = h('div', { class: 'who-in', style: 'flex:1' }, adminForm(p, () => w.replaceChildren(...kids)), access(p));
        w.replaceChildren(box); box.querySelector('[name=name]').focus();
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
  const read = <T extends z.ZodType>(shape: T, req: Request, res: Response): z.output<T> | null => {
    const b = shape.safeParse(req.body ?? {});
    if (!b.success) { res.status(400).json({ error: b.error.issues[0].message }); return null; }
    return b.data;
  };

  r.get("/people", async (req, res) => {
    const u = await getUser(req);
    if (!u) return void res.redirect(`/signin?next=${encodeURIComponent("/people")}`);
    if (u.partner) return void res.redirect("/partner"); // the directory is for curators
    const admin = isAdmin(u.email);
    const list = await db.select({ p: people, login: user.email, joined: user.emailVerified }).from(people)
      .leftJoin(user, eq(user.id, people.userId)).orderBy(asc(people.createdAt));
    res.send(page("People — Curators Row", peoplePage(list.map((x) => (admin ? { ...x.p, login: x.login, joined: x.joined } : x.p)), admin)));
  });
  const photoBody = express.raw({ type: ["image/*", "application/octet-stream"], limit: "25mb" });
  const storePhoto = async (req: Request, res: Response) => {
    if (!storageReady) { res.status(503).json({ error: "Photo storage isn't set up yet" }); return null; }
    if (!Buffer.isBuffer(req.body) || !req.body.length) { res.status(400).json({ error: "No photo received" }); return null; }
    try { return await savePhoto(req.body); }
    catch { res.status(400).json({ error: "That file isn't a photo we can read. Try a JPG or PNG." }); return null; }
  };
  // Stored first, then saved onto the person with the rest of the form.
  r.post("/api/people/photo", needAdmin, photoBody, async (req, res) => {
    const photo = await storePhoto(req, res); if (photo) res.status(201).json({ photo });
  });
  r.post("/api/people", needAdmin, async (req, res) => {
    const b = read(Body, req, res); if (!b) return;
    const id = randomUUID();
    await db.insert(people).values({ id, ...b });
    res.status(201).json({ id });
  });
  r.patch("/api/people/:id", needAdmin, async (req, res) => {
    const b = read(Body, req, res); if (!b) return;
    const [old] = await db.select({ photo: people.photo }).from(people).where(eq(people.id, String(req.params.id)));
    const done = await db.update(people).set(b).where(eq(people.id, String(req.params.id))).returning({ id: people.id });
    if (!done.length) return void res.status(404).json({ error: "They're no longer in People" });
    if (old?.photo && b.photo !== undefined && b.photo !== old.photo) await deletePhoto(old.photo);
    res.json({ ok: true });
  });
  // A partner account exists only for its entry, so it goes when the access does. A curator's account stays.
  const dropAccount = async (userId: string | null) => {
    if (userId) await db.delete(user).where(and(eq(user.id, userId), eq(user.partner, true)));
  };
  r.delete("/api/people/:id", needAdmin, async (req, res) => {
    const [gone] = await db.delete(people).where(eq(people.id, String(req.params.id))).returning({ photo: people.photo, userId: people.userId });
    if (gone?.photo) await deletePhoto(gone.photo);
    await dropAccount(gone?.userId ?? null);
    res.json({ ok: true });
  });

  // --- Partner access: the admin invites; the partner edits their own entry and nothing else ---
  r.post("/api/people/:id/invite", needAdmin, async (req, res) => {
    const b = read(z.object({ email: z.email("That email doesn't look right"), via: z.enum(["email", "text"]) }), req, res); if (!b) return;
    const email = b.email.toLowerCase();
    const [p] = await db.select().from(people).where(eq(people.id, String(req.params.id)));
    if (!p) return void res.status(404).json({ error: "They're no longer in People" });
    let [u] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (p.userId && p.userId !== u?.id) return void res.status(409).json({ error: "Someone else has access. Remove theirs first." });
    if (u) {
      const [other] = await db.select({ name: people.name }).from(people).where(and(eq(people.userId, u.id), ne(people.id, p.id)));
      if (other) return void res.status(409).json({ error: `That email already manages ${other.name}.` });
    } else {
      [u] = await db.insert(user).values({ id: randomUUID(), name: p.name, email, emailVerified: false, partner: true }).returning({ id: user.id });
    }
    await db.update(people).set({ userId: u.id }).where(eq(people.id, p.id));
    // "text": keep the link and hand it back, so the admin texts it from their own phone.
    let link: string | undefined;
    if (b.via === "text") linkCatchers.set(email, (url) => { link = url; });
    try { await auth.api.signInMagicLink({ body: { email, callbackURL: "/partner" }, headers: fromNodeHeaders(req.headers) }); }
    catch (e) { console.error("[people] invite failed:", (e as Error).message); return void res.status(502).json({ error: "The invite couldn't be sent. Try again." }); }
    finally { linkCatchers.delete(email); }
    res.json({ ok: true, link });
  });
  r.delete("/api/people/:id/access", needAdmin, async (req, res) => {
    const [p] = await db.select({ userId: people.userId }).from(people).where(eq(people.id, String(req.params.id)));
    await db.update(people).set({ userId: null }).where(eq(people.id, String(req.params.id)));
    await dropAccount(p?.userId ?? null);
    res.json({ ok: true });
  });

  // The entry is always found from who is signed in, never from the request.
  const mine = async (req: Request) => {
    const u = await getUser(req);
    return u ? (await db.select().from(people).where(eq(people.userId, u.id)))[0] ?? null : null;
  };
  const needMine = async (req: Request, res: Response, next: NextFunction) => {
    const p = await mine(req);
    if (!p) return void res.status(403).json({ error: "You're not signed in as a partner" });
    res.locals.mine = p; next();
  };
  r.get("/partner", async (req, res) => {
    const u = await getUser(req);
    if (!u) return void res.redirect(`/signin?next=${encodeURIComponent("/partner")}${typeof req.query.error === "string" ? `&error=${encodeURIComponent(req.query.error)}` : ""}`);
    const p = await mine(req);
    if (!p) return void (u.partner ? res.status(404).send(page("Your profile — Curators Row", `<div class="msg">There's no profile on this account. Email <a href="mailto:${HELLO}">${HELLO}</a>.</div>`)) : res.redirect("/me"));
    res.send(page("Your profile — Curators Row", partnerPage(p)));
  });
  r.patch("/api/partner", needMine, async (req, res) => {
    const b = read(Mine, req, res); if (!b) return;
    await db.update(people).set(b).where(eq(people.id, res.locals.mine.id));
    res.json({ ok: true });
  });
  r.post("/api/partner/photo", needMine, photoBody, async (req, res) => {
    const photo = await storePhoto(req, res); if (!photo) return;
    await db.update(people).set({ photo }).where(eq(people.id, res.locals.mine.id));
    if (res.locals.mine.photo) await deletePhoto(res.locals.mine.photo);
    res.status(201).json({ photo });
  });
  r.delete("/api/partner/photo", needMine, async (_req, res) => {
    await db.update(people).set({ photo: null }).where(eq(people.id, res.locals.mine.id));
    if (res.locals.mine.photo) await deletePhoto(res.locals.mine.photo);
    res.json({ ok: true });
  });
  return r;
}
