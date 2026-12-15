import { Resend } from "resend";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY.trim()) : null;
// Tolerate quotes/whitespace pasted into the env var.
const from = (process.env.MAIL_FROM ?? "Curators Row <onboarding@resend.dev>").trim().replace(/^["']|["']$/g, "");

// Every email gets a plain-text twin (spam filters like it, and some people read mail that way).
const toText = (html: string) => html
  .replace(/<(style|head)[\s\S]*?<\/\1>/gi, "").replace(/<div style="display:none[^>]*>[\s\S]*?<\/div>/gi, "")
  .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, u, t) => { const label = String(t).replace(/<[^>]+>/g, "").trim(); return label && label !== u ? `${label} (${u})` : u; })
  .replace(/<\/(p|tr|h1|h2|div|blockquote)>/gi, "\n").replace(/<br\s*\/?>/gi, "\n")
  .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

export async function sendMail(to: string, subject: string, html: string, opts: { text?: string; headers?: Record<string, string>; replyTo?: string } = {}) {
  if (!resend) {
    console.log(`[mail:dev] to=${to} subject=${subject}\n${html}\n`);
    return;
  }
  const { error } = await resend.emails.send({ from, to, subject, html, ...opts, text: opts.text ?? toText(html) });
  if (error) {
    console.error(`[mail] Resend refused (from="${from}", to=${to}): ${error.name}: ${error.message}`);
    throw new Error(`Resend: ${error.message}`);
  }
}

// Non-secret diagnostics for /healthz: which sender is live, and does Resend
// consider its domain verified? (Never exposes the API key.)
export async function mailDiagnostics() {
  const sender = from.match(/<([^>]+)>/)?.[1] ?? from;
  const domain = sender.split("@")[1] ?? "";
  const out: Record<string, unknown> = { sender, mode: resend ? "resend" : "log-only" };
  if (!resend) return out;
  try {
    const r = await resend.domains.list();
    if (r.error) { out.domainCheck = `${r.error.name}: ${r.error.message}`.slice(0, 140); return out; }
    const list = ((r.data as unknown as { data?: { name: string; status: string }[] })?.data
      ?? (r.data as unknown as { name: string; status: string }[]) ?? []);
    const match = list.find((d) => d.name === domain);
    out.senderDomain = domain;
    out.senderDomainStatus = match ? match.status : "NOT FOUND in this Resend account";
  } catch (e) { out.domainCheck = (e as Error).message.slice(0, 140); }
  return out;
}
