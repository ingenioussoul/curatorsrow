import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import type { InferenceSession as Session } from "onnxruntime-node";

// Background removal on our own server, no outside service. Model: IS-Net
// (DIS, general use), Apache-2.0, as published by the rembg project. It is
// downloaded once on first use (~180 MB) and checked against a fixed hash.
const MODEL_URL = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx";
const MODEL_SHA256 = "60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a";
const MODEL_DIR = process.env.MODEL_DIR || join(process.cwd(), ".models");
const MODEL_FILE = join(MODEL_DIR, "isnet-general-use.onnx");
const SIZE = 1024; // the model's input size

export const cutoutEnabled = process.env.CUTOUT !== "off";

async function ensureModel() {
  if (existsSync(MODEL_FILE)) return;
  mkdirSync(MODEL_DIR, { recursive: true });
  const tmp = `${MODEL_FILE}.${process.pid}.part`;
  const r = await fetch(MODEL_URL);
  if (!r.ok || !r.body) throw new Error(`model download failed: ${r.status}`);
  await pipeline(Readable.fromWeb(r.body as any), createWriteStream(tmp));
  const sum = createHash("sha256").update(readFileSync(tmp)).digest("hex");
  if (sum !== MODEL_SHA256) throw new Error("model download corrupted");
  renameSync(tmp, MODEL_FILE);
}

let session: Promise<Session> | null = null;
const getSession = () => {
  session ??= (async () => {
    await ensureModel();
    const ort = await import("onnxruntime-node");
    return ort.InferenceSession.create(MODEL_FILE, { intraOpNumThreads: 2 });
  })().catch((e) => { session = null; throw e; });
  return session;
};

// Start loading in the background so the first upload isn't slow.
export const warmCutout = () => { if (cutoutEnabled) getSession().catch((e) => console.error("cutout model:", e.message)); };

// One at a time: the model is memory-hungry, and uploads are rare.
let queue: Promise<unknown> = Promise.resolve();

/** A soft mask (one byte per pixel, 255 = object) the size of the image. */
async function mask(rgb: Buffer, w: number, h: number): Promise<Buffer> {
  const ort = await import("onnxruntime-node");
  const s = await getSession();
  const small = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
    .resize(SIZE, SIZE, { fit: "fill" }).raw().toBuffer();
  let max = 1; for (const v of small) if (v > max) max = v;
  const n = SIZE * SIZE, x = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) x[c * n + i] = small[i * 3 + c] / max - 0.5;
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", x, [1, 3, SIZE, SIZE]) });
  const p = out[s.outputNames[0]].data as Float32Array;
  let lo = Infinity, hi = -Infinity; for (let i = 0; i < n; i++) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; }
  const m = Buffer.alloc(n), span = hi - lo || 1;
  for (let i = 0; i < n; i++) m[i] = Math.round(((p[i] - lo) / span) * 255);
  return sharp(m, { raw: { width: SIZE, height: SIZE, channels: 1 } }).resize(w, h, { fit: "fill" }).extractChannel(0).raw().toBuffer();
}

/**
 * Cut the piece out, crop to it, and centre it on a transparent 3:4 canvas
 * with the same margins every time, so every piece sits at the same size in
 * the gallery. Returns a PNG, or null when nothing clear was found.
 */
/** Share of the 3:4 canvas the piece may fill, each way. */
export const FIT = 0.88;

export function cutout(input: Buffer): Promise<Buffer | null> {
  const run = queue.then(async () => {
    // Work at up to 1600px; that is the largest size we store.
    const { data: rgb, info } = await sharp(input, { failOn: "none" }).rotate()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
    const { width: w, height: h } = info;
    if (info.channels !== 3) throw new Error("unexpected channels");
    const a = await mask(rgb, w, h);

    // Bounding box of the object; ignore faint haze.
    let x0 = w, y0 = h, x1 = -1, y1 = -1, solid = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = a[y * w + x];
      if (v > 128) solid++;
      if (v > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    // Nothing found, or the "object" is basically the whole frame: keep the photo as it is.
    if (x1 < 0 || solid < w * h * 0.01 || solid > w * h * 0.95) return null;

    const rgba = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = a[i];
    }
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    const piece = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } })
      .extract({ left: x0, top: y0, width: cw, height: ch }).png().toBuffer();

    // Canvas 1200x1600 (3:4). The piece fits inside 88% x 88% of it, centred.
    const W = 1200, H = 1600, bw = Math.round(W * FIT), bh = Math.round(H * FIT);
    const k = Math.min(bw / cw, bh / ch);
    const pw = Math.max(1, Math.round(cw * k)), ph = Math.max(1, Math.round(ch * k));
    const scaled = await sharp(piece).resize(pw, ph, { fit: "fill" }).png().toBuffer();
    return sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: scaled, left: Math.round((W - pw) / 2), top: Math.round((H - ph) / 2) }])
      .png().toBuffer();
  });
  queue = run.catch(() => {});
  return run;
}
