import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

// Read a public web page's preview (Open Graph / Twitter tags) so a curator can
// turn a link into a find without retyping it. Public http(s) addresses only.
export type Preview = { url: string; title?: string; description?: string; siteName?: string; image?: string };

const privateIp = (ip: string) => {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return privateIp(v.slice(7));
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
};

async function safeUrl(raw: string): Promise<URL> {
  const u = new URL(raw);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only web links (https://…) can be read.");
  if (u.username || u.password || (u.port && !["80", "443"].includes(u.port))) throw new Error("That link can't be read.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw new Error("That link can't be read.");
  return u;
}

// Follows up to 3 redirects, checking each hop. Returns the response and the final address.
export async function fetchPublic(raw: string, accept: string, maxBytes: number): Promise<{ buf: Buffer; type: string; url: string }> {
  let url = (await safeUrl(raw)).toString();
  for (let hop = 0; hop < 4; hop++) {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { accept, "user-agent": "Mozilla/5.0 (compatible; CuratorsRowPreview/1.0)" } });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = (await safeUrl(new URL(r.headers.get("location")!, url).toString())).toString(); continue; }
    if (!r.ok || !r.body) throw new Error(`The site answered ${r.status}.`);
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { n += c.length; if (n > maxBytes) break; chunks.push(Buffer.from(c)); }
    return { buf: Buffer.concat(chunks), type: r.headers.get("content-type") ?? "", url };
  }
  throw new Error("Too many redirects.");
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/\s+/g, " ").trim();

export async function readPreview(raw: string): Promise<Preview> {
  const { buf, url } = await fetchPublic(raw, "text/html,application/xhtml+xml", 1_500_000);
  const html = buf.toString("utf8");
  const meta: Record<string, string> = {};
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = /(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const val = /content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    if (key && val && !(key in meta)) meta[key] = decode(val);
  }
  const titleTag = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
  const pick = (...k: string[]) => k.map((x) => meta[x]).find(Boolean);
  const img = pick("og:image:secure_url", "og:image", "twitter:image", "twitter:image:src");
  let image: string | undefined;
  try { if (img) image = new URL(img, url).toString(); } catch {}
  return {
    url,
    title: (pick("og:title", "twitter:title") ?? (titleTag ? decode(titleTag) : undefined))?.slice(0, 200),
    description: pick("og:description", "twitter:description", "description")?.slice(0, 600),
    siteName: (pick("og:site_name") ?? new URL(url).hostname.replace(/^www\./, "")).slice(0, 120),
    image,
  };
}
