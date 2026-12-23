import "dotenv/config";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { FIT, cutout, cutoutEnabled } from "./cutout.js";
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

// Railway buckets are S3-compatible. Railway names the variables a few ways
// depending on how the bucket is connected, so accept the common ones.
const pick = (...names: string[]) => {
  for (const n of names) { const v = process.env[n]?.trim(); if (v) return { name: n, value: v }; }
  return null;
};
const endpoint = pick("S3_ENDPOINT", "AWS_ENDPOINT_URL_S3", "AWS_ENDPOINT_URL", "BUCKET_ENDPOINT", "ENDPOINT");
const bucket = pick("S3_BUCKET", "AWS_S3_BUCKET_NAME", "BUCKET_NAME", "BUCKET");
const keyId = pick("S3_ACCESS_KEY_ID", "AWS_ACCESS_KEY_ID", "ACCESS_KEY_ID");
const secret = pick("S3_SECRET_ACCESS_KEY", "AWS_SECRET_ACCESS_KEY", "SECRET_ACCESS_KEY");
const region = pick("S3_REGION", "AWS_DEFAULT_REGION", "AWS_REGION", "REGION")?.value ?? "auto";

export const storageReady = Boolean(endpoint && bucket && keyId && secret);

const s3 = storageReady
  ? new S3Client({
      endpoint: endpoint!.value.startsWith("http") ? endpoint!.value : `https://${endpoint!.value}`,
      region,
      credentials: { accessKeyId: keyId!.value, secretAccessKey: secret!.value },
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true",
      // Non-AWS S3 services can reject the newer default checksum headers.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    })
  : null;

// Which pieces of config were found (names only, never values).
export const storageConfig = () => ({
  endpoint: endpoint?.name ?? null, bucket: bucket?.name ?? null,
  accessKeyId: keyId?.name ?? null, secretAccessKey: secret?.name ?? null,
});

export async function storageCheck(): Promise<string> {
  if (!s3) return "not configured";
  try { await s3.send(new HeadBucketCommand({ Bucket: bucket!.value })); return "ok"; }
  catch (e) { return `error: ${(e as Error).name}`; }
}

// Originals are JPEG; background-removed cut-outs are WebP, which keeps transparency.
export const IMG_PATH = /^\/img\/[0-9a-f-]{36}\.(jpg|webp)$/;
export const IMG_FILE = /^[0-9a-f-]{36}(-t)?\.(jpg|webp)$/;
export const thumbOf = (url: string) => (IMG_PATH.test(url) ? url.replace(/\.(jpg|webp)$/, "-t.$1") : url);

// Orient from EXIF, strip metadata (location, camera), and make a full-size
// and a grid-size JPEG. Returns the path the app serves the photo from.
export async function savePhoto(input: Buffer): Promise<string> {
  if (!s3) throw new Error("Photo storage is not configured");
  // Cut-outs (transparent PNG/HEIC) sit on the card's mat colour instead of turning black in JPEG.
  const base = sharp(input, { failOn: "none" }).rotate().flatten({ background: "#e9e4d8" });
  const [full, thumb] = await Promise.all([
    base.clone().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer(),
    base.clone().resize({ width: 600, height: 600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer(),
  ]);
  const id = randomUUID();
  await Promise.all([put(`${id}.jpg`, full, "image/jpeg"), put(`${id}-t.jpg`, thumb, "image/jpeg")]);
  return `/img/${id}.jpg`;
}

const put = (name: string, body: Buffer, type: string) =>
  s3!.send(new PutObjectCommand({ Bucket: bucket!.value, Key: `img/${name}`, Body: body, ContentType: type }));

// Remove the background and store the piece on a transparent 3:4 canvas, so
// every piece sits at the same size on whatever colour the page is.
// Returns null (and stores nothing) when the background can't be removed cleanly.
export async function saveCutout(input: Buffer): Promise<string | null> {
  if (!s3 || !cutoutEnabled) return null;
  let png: Buffer | null;
  try { png = await cutout(input); } catch (e) { console.error("cutout failed:", (e as Error).message); return null; }
  if (!png) return null;
  const [full, thumb] = await Promise.all([
    sharp(png).webp({ quality: 86, alphaQuality: 90 }).toBuffer(),
    sharp(png).resize({ width: 450, height: 600 }).webp({ quality: 82, alphaQuality: 90 }).toBuffer(),
  ]);
  const id = randomUUID();
  await Promise.all([put(`${id}.webp`, full, "image/webp"), put(`${id}-t.webp`, thumb, "image/webp")]);
  return `/img/${id}.webp`;
}

// The same, for a photo we already store.
export async function cutoutStored(src: string): Promise<string | null> {
  const f = IMG_PATH.test(src) ? await getPhoto(src.slice(5)) : null;
  if (!f) return null;
  const chunks: Buffer[] = [];
  for await (const c of f.body as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
  return saveCutout(Buffer.concat(chunks));
}

export async function getPhoto(file: string) {
  if (!s3) return null;
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket: bucket!.value, Key: `img/${file}` }));
    return r.Body ? { body: r.Body as NodeJS.ReadableStream, length: r.ContentLength, type: file.endsWith(".webp") ? "image/webp" : "image/jpeg" } : null;
  } catch { return null; }
}

export async function deletePhoto(url: string) {
  if (!s3 || !IMG_PATH.test(url)) return;
  for (const f of [url.slice(5), thumbOf(url).slice(5)])
    await s3.send(new DeleteObjectCommand({ Bucket: bucket!.value, Key: `img/${f}` })).catch(() => {});
}

// Reframe a stored photo inside the 3:4 tile: zoom 1 fits the whole photo, x and y move its centre
// as fractions of the frame. Space the photo doesn't cover stays transparent, like a cut-out.
export async function reframePhoto(src: string, zoom: number, x: number, y: number): Promise<string> {
  if (!s3 || !IMG_PATH.test(src)) throw new Error("Photo not found");
  const f = await getPhoto(src.slice(5));
  if (!f) throw new Error("Photo not found");
  const chunks: Buffer[] = [];
  for await (const c of f.body as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
  const input = sharp(Buffer.concat(chunks), { failOn: "none" }).rotate().ensureAlpha();
  const { width: iw = 1, height: ih = 1 } = await input.metadata();
  const W = 1200, H = 1600, s = Math.min(W / iw, H / ih) * zoom;
  const dw = Math.max(1, Math.round(iw * s)), dh = Math.max(1, Math.round(ih * s));
  const left = Math.round(W / 2 + x * W - dw / 2), top = Math.round(H / 2 + y * H - dh / 2);
  const x0 = Math.max(0, left), y0 = Math.max(0, top), x1 = Math.min(W, left + dw), y1 = Math.min(H, top + dh);
  if (x1 <= x0 || y1 <= y0) throw new Error("The photo is out of the frame");
  const part = await input.resize(dw, dh).extract({ left: x0 - left, top: y0 - top, width: x1 - x0, height: y1 - y0 }).png().toBuffer();
  const png = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: part, left: x0, top: y0 }]).png().toBuffer();
  const [full, thumb] = await Promise.all([
    sharp(png).webp({ quality: 86, alphaQuality: 90 }).toBuffer(),
    sharp(png).resize({ width: 450, height: 600 }).webp({ quality: 82, alphaQuality: 90 }).toBuffer(),
  ]);
  const id = randomUUID();
  await Promise.all([put(`${id}.webp`, full, "image/webp"), put(`${id}-t.webp`, thumb, "image/webp")]);
  return `/img/${id}.webp`;
}

// One-time pass for cut-outs made before pieces were sized up: if a stored photo is an untouched
// cut-out at the old size (centred, filling 80% of the width or 84% of the height), store it again
// at the new size. Framed photos and plain photos don't match and are left as they are.
export async function refitCutout(src: string): Promise<string | null> {
  if (!s3 || !/\.webp$/.test(src) || !IMG_PATH.test(src)) return null;
  const f = await getPhoto(src.slice(5));
  if (!f) return null;
  const chunks: Buffer[] = [];
  for await (const c of f.body as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
  const img = sharp(Buffer.concat(chunks), { failOn: "none" }).ensureAlpha();
  const { data, info } = await img.clone().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
  const W = 1200, H = 1600;
  if (info.width !== W || info.height !== H) return null;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
    if (data[y * W + x] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1, near = (a: number, b: number) => Math.abs(a - b) <= 6;
  const centred = near(x0, W - 1 - x1) && near(y0, H - 1 - y1);
  const oldSize = near(cw, W * 0.8) || near(ch, H * 0.84);
  if (!centred || !oldSize) return null;
  const k = Math.min((W * FIT) / cw, (H * FIT) / ch);
  const pw = Math.round(cw * k), ph = Math.round(ch * k);
  const scaled = await img.clone().extract({ left: x0, top: y0, width: cw, height: ch }).resize(pw, ph, { fit: "fill" }).png().toBuffer();
  const png = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: scaled, left: Math.round((W - pw) / 2), top: Math.round((H - ph) / 2) }]).png().toBuffer();
  const [full, thumb] = await Promise.all([
    sharp(png).webp({ quality: 86, alphaQuality: 90 }).toBuffer(),
    sharp(png).resize({ width: 450, height: 600 }).webp({ quality: 82, alphaQuality: 90 }).toBuffer(),
  ]);
  const id = randomUUID();
  await Promise.all([put(`${id}.webp`, full, "image/webp"), put(`${id}-t.webp`, thumb, "image/webp")]);
  return `/img/${id}.webp`;
}
