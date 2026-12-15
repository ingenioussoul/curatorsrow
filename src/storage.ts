import "dotenv/config";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { cutout, cutoutEnabled } from "./cutout.js";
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
