export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const css = `
*{box-sizing:border-box}body{margin:0;font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#111;background:#fff}
header{padding:20px 24px;border-bottom:1px solid #ddd;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
h1{font-size:15px;margin:0;font-weight:600}p{margin:4px 0;color:#555;max-width:60ch}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:1px;background:#ddd;border-bottom:1px solid #ddd}
.card{background:#fff;padding:12px}.card img{width:100%;aspect-ratio:1;object-fit:cover;display:block;background:#f2f2f2}
.card b{display:block;margin-top:8px;font-weight:600}.card span{color:#777}
form.follow{display:flex;gap:8px;align-items:center}input{font:inherit;padding:6px 8px;border:1px solid #bbb;border-radius:0}
button{font:inherit;padding:6px 12px;border:1px solid #111;background:#111;color:#fff;border-radius:0;cursor:pointer}
.sold img{opacity:.45}.msg{padding:24px}.msg h1{margin-bottom:12px}.card button{margin-top:10px}.card span{display:block}`;

export const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;

export const money = (c: number | null) => (c == null ? "" : `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0 })}`);
