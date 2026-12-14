export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const css = `body.narrow{max-width:960px;margin:0 auto;min-height:100vh;border-left:1px solid #ddd;border-right:1px solid #ddd}
*{box-sizing:border-box}body{margin:0;font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#111;background:#fff}
header{padding:20px 24px;border-bottom:1px solid #ddd;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
h1{font-size:15px;margin:0;font-weight:600}h1.line{font-size:15px;line-height:1.5}.soft{font-weight:400;color:#777}p{margin:4px 0;color:#555;max-width:60ch}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr));border-top:1px solid #ddd}
.card{background:#fff;padding:12px;border-right:1px solid #ddd;border-bottom:1px solid #ddd}.card img{width:100%;aspect-ratio:1;object-fit:cover;display:block;background:#f2f2f2}
.card b{display:block;margin-top:8px;font-weight:600}a.card{text-decoration:none;color:inherit;display:block}.card span{color:#777}
form.follow{display:flex;gap:8px;align-items:center}input{font:inherit;padding:6px 8px;border:1px solid #bbb;border-radius:0}
button{font:inherit;padding:6px 12px;border:1px solid #111;background:#111;color:#fff;border-radius:0;cursor:pointer}
.sold img{opacity:.45}.msg{padding:24px}nav a{color:#111;margin-left:16px}a{color:inherit}.rows{border-top:1px solid #ddd}.row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 24px;border-bottom:1px solid #ddd;flex-wrap:wrap}small{display:block;color:#777}form.stack{display:flex;flex-direction:column;gap:8px;max-width:420px}form.stack input,form.follow input{min-width:0}form.follow input{flex:1;max-width:320px}.chan{border-top:1px solid #ddd}.chead{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:20px 24px 8px;flex-wrap:wrap}.chead form{width:100%}.acts a{align-self:center;margin-right:6px}.chan details{padding:8px 24px 16px}summary{cursor:pointer;padding:4px 0}.prow{flex-wrap:wrap;display:flex;gap:12px;align-items:center;padding:10px 24px;border-top:1px solid #eee}.prow img{width:56px;height:56px;object-fit:cover;background:#f2f2f2;flex:none}.prow>div:nth-child(2){flex:1;min-width:0}.acts{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}button.ghost{background:#fff;color:#111}.empty{padding:8px 24px 20px}.preview{max-width:160px;max-height:160px;object-fit:cover}@media(pointer:coarse){input,button{font-size:16px;min-height:44px}summary{min-height:44px;display:flex;align-items:center}}@media(max-width:600px){.prow .acts{flex-basis:100%;justify-content:flex-start;margin-left:68px}.grid{grid-template-columns:repeat(2,1fr)}.card{padding:8px}}.msg h1{margin-bottom:12px}.card button{margin-top:10px}.card span{display:block}`;

export const page = (title: string, body: string, cls = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${css}</style></head><body${cls ? ` class="${cls}"` : ""}>${body}</body></html>`;

export const money = (c: number | null) => (c == null ? "" : `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0 })}`);

