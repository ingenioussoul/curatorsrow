import { BASE_URL } from "./config.js";
import { esc } from "./views.js";

// One look for every email: cream page, olive wordmark, Georgia, one olive button.
// Inline styles and tables only, because mail apps ignore stylesheets.
const INK = "#2b2a1e", MUTED = "#7b775f", LINE = "#dcd6ca", OLIVE = "#454d28", BG = "#f4f1ea";
const FONT = "Georgia,'Iowan Old Style','Palatino Linotype',Palatino,serif";

export const p = (html: string) => `<p style="margin:0 0 16px;font-size:17px;line-height:1.6;color:${INK}">${html}</p>`;

export function button(label: string, url: string) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:8px 0 22px"><tr><td style="background:${INK};border-radius:12px">
    <a href="${esc(url)}" style="display:inline-block;padding:13px 28px;font:17px ${FONT};color:#f7f5ea;text-decoration:none">${esc(label)}</a></td></tr></table>`;
}

// A small label/value table, e.g. an order summary.
export function summary(rows: [string, string][], strongLast = false) {
  const tr = rows.map(([k, v], i) => {
    const last = strongLast && i === rows.length - 1;
    return `<tr><td style="padding:8px 0;border-top:1px solid ${LINE};color:${last ? INK : MUTED};font-size:15px">${esc(k)}</td>
      <td align="right" style="padding:8px 0;border-top:1px solid ${LINE};font-size:15px;color:${INK};${last ? "font-weight:bold" : ""}">${esc(v)}</td></tr>`;
  }).join("");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:6px 0 20px;border-bottom:1px solid ${LINE}">${tr}</table>`;
}

export function emailShell(o: { preview: string; heading: string; sub?: string; body: string; footer?: string }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:${BG}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(o.preview)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${BG}"><tr><td align="center" style="padding:28px 14px">
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;font-family:${FONT}">
  <tr><td style="padding:0 0 22px"><a href="${BASE_URL}" style="font-size:15px;letter-spacing:.18em;text-transform:uppercase;color:${OLIVE};text-decoration:none">Curators Row</a></td></tr>
  <tr><td style="padding:0 0 ${o.sub ? "4px" : "18px"};font-size:22px;line-height:1.25;color:${INK}">${esc(o.heading)}</td></tr>
  ${o.sub ? `<tr><td style="padding:0 0 20px;font-size:17px;font-style:italic;color:${MUTED}">${esc(o.sub)}</td></tr>` : ""}
  <tr><td style="font-size:17px;line-height:1.6;color:${INK}">${o.body}</td></tr>
  <tr><td style="padding:26px 0 0;border-top:1px solid ${LINE};font-size:15px;line-height:1.6;color:${MUTED}">${o.footer ?? `Curators Row · Considered homes, furnishings and lighting`}</td></tr>
 </table></td></tr></table></body></html>`;
}
