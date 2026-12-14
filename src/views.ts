export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// One design system for every page. Light warm olive; Georgia for a gallery feel;
// header, content and footer all share the same .shell width.
const css = `
:root{--bg:#f3f1e4;--mat:#e7e4d0;--ink:#2b2a1e;--muted:#7b775f;--line:#d6d3bb;--olive:#5b6535;--olive-d:#454d28}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font:16px/1.6 Georgia,'Iowan Old Style','Palatino Linotype',Palatino,serif;-webkit-font-smoothing:antialiased}
.shell{width:100%;max-width:1360px;margin:0 auto;padding:0 32px}.page{flex:1}
body.narrow .shell{max-width:960px}
a{color:inherit;text-underline-offset:3px;text-decoration-color:#b3af95}a:hover{color:var(--olive-d)}
.top{padding:26px 0 0}.mark{font-size:15px;letter-spacing:.16em;text-transform:uppercase;text-decoration:none;color:var(--olive-d)}.mark:hover{color:var(--ink)}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:14px 24px;flex-wrap:wrap;padding:30px 0 22px;border-bottom:1px solid var(--line)}
h1{font-size:26px;font-weight:400;line-height:1.25;margin:0;letter-spacing:-.005em}
header h1.line{font-size:28px}.soft{font-weight:400;font-style:italic;color:var(--muted);font-size:.64em;letter-spacing:0}
nav a{margin-left:20px;font-size:14px;letter-spacing:.04em}
p{margin:4px 0;color:var(--muted);max-width:62ch}small{display:block;color:var(--muted)}
input{font:inherit;font-size:15px;padding:10px 12px;border:1px solid #bfbb9f;border-radius:2px;background:#faf9f0;color:var(--ink);min-width:0}
input:focus{outline:2px solid var(--olive);outline-offset:1px;border-color:var(--olive)}input::placeholder{color:#a19d85}
button{font:inherit;font-size:13px;letter-spacing:.1em;text-transform:uppercase;padding:11px 18px;border:1px solid var(--olive-d);background:var(--olive-d);color:#f3f1e4;border-radius:2px;cursor:pointer}
button:hover{background:var(--olive)}button:disabled{opacity:.5;cursor:default}
button.ghost{background:transparent;color:var(--olive-d)}button.ghost:hover{background:var(--mat)}
form.follow{display:flex;gap:8px;align-items:center}form.follow input{flex:1;width:260px}
form.stack{display:flex;flex-direction:column;gap:10px;max-width:440px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,230px),1fr));gap:40px 24px;padding:32px 0 72px}
.card{display:block;text-decoration:none;color:inherit}
.card img{width:100%;aspect-ratio:1;object-fit:contain;padding:7%;background:var(--mat);display:block}
.card b{display:block;margin-top:12px;font-weight:400;font-size:17px;line-height:1.3}
.card span{display:block;color:var(--muted);font-style:italic;font-size:15px}
.sold img{opacity:.5}
.msg{padding:30px 0}.msg h1{font-size:19px;margin-bottom:10px}
.rows{border-top:1px solid var(--line)}.row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}
.chan{border-top:1px solid var(--line);padding:6px 0 12px}
.chead{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:20px 0 8px;flex-wrap:wrap}.chead form{width:100%}.chead h1{font-size:21px}
.acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-end}.acts a{margin-right:6px;font-size:14px}
.chan details{padding:8px 0 16px}summary{cursor:pointer;padding:6px 0;color:var(--olive-d)}
.prow{display:flex;gap:14px;align-items:center;padding:12px 0;border-top:1px solid var(--line);flex-wrap:wrap}
.prow img{width:64px;height:64px;object-fit:contain;padding:4px;background:var(--mat);flex:none}.prow>div:nth-child(2){flex:1;min-width:0}.prow b{font-weight:400;font-size:17px}
.empty{padding:8px 0 20px}.preview{max-width:160px;max-height:160px;object-fit:cover}
.foot{display:flex;justify-content:space-between;gap:10px 24px;flex-wrap:wrap;padding:26px 0 40px;border-top:1px solid var(--line);color:var(--muted);font-size:14px}
.foot nav a{margin:0 0 0 20px}
@media(pointer:coarse){input,button{min-height:44px}input{font-size:16px}button{font-size:14px}summary{min-height:44px;display:flex;align-items:center}}
@media(max-width:600px){.shell{padding:0 18px}.top{padding-top:20px}header{padding:20px 0 16px}header h1.line{font-size:23px}h1{font-size:23px}
.grid{grid-template-columns:repeat(2,1fr);gap:28px 12px;padding:22px 0 48px}.card b{font-size:16px}
form.follow{width:100%}form.follow input{width:auto}.prow .acts{flex-basis:100%;justify-content:flex-start;margin-left:78px}
.foot nav a{margin:0 16px 0 0}}`;

export const page = (title: string, body: string, cls = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f3f1e4"><title>${esc(title)}</title><style>${css}</style></head><body${cls ? ` class="${cls}"` : ""}>
<div class="shell page"><div class="top"><a class="mark" href="/">Curators Row</a></div>${body}</div>
<footer class="shell"><div class="foot"><span>Curators Row · Invite-only home furnishings</span><nav><a href="/">Browse</a><a href="/signin">Curator sign-in</a></nav></div></footer></body></html>`;

export const money = (c: number | null) => (c == null ? "" : `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0 })}`);
