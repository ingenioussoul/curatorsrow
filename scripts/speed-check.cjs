// Daily speed check for curatorsrow.com.
// Times the main pages the way a phone visitor sees them and compares each to a budget.
// Run: node scripts/speed-check.cjs [base-url]   (needs Playwright with Chromium)
// Exits 1 when any page is over budget, so a scheduled run can tell at a glance.
const { chromium } = require("playwright");

const BASE = (process.argv[2] || "https://curatorsrow.com").replace(/\/$/, "");
const RUNS = 3; // each page is loaded this many times; the middle result counts
// Budgets: comfortably above today's numbers (Dec 2026: ~0.2s server, ~110 KB per page),
// low enough that a real slowdown trips them.
const BUDGET = { serverMs: 700, readyMs: 1500, kb: 400, tapMs: 300 };

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: "CuratorsRow-SpeedCheck" });
  const page = await ctx.newPage();

  // Find a live channel and piece from the home page, so the check follows real content.
  await page.goto(BASE + "/", { waitUntil: "load" });
  const channel = await page.locator('a[href^="/c/"]').first().getAttribute("href").catch(() => null);
  let piece = null;
  if (channel) {
    await page.goto(BASE + channel, { waitUntil: "load" });
    piece = await page.locator('a[href^="/p/"]').first().getAttribute("href").catch(() => null);
  }
  const paths = ["/", channel, piece, "/standard"].filter(Boolean);

  const rows = [];
  for (const path of paths) {
    const server = [], ready = [], kb = [];
    for (let i = 0; i < RUNS; i++) {
      const p = await ctx.newPage();
      let bytes = 0;
      p.on("response", async (r) => { try { bytes += (await r.body()).length; } catch {} });
      await p.goto(BASE + path, { waitUntil: "load" });
      await p.waitForTimeout(300);
      const t = await p.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; return { server: n.responseStart, ready: n.loadEventEnd || n.domContentLoadedEventEnd }; });
      server.push(Math.round(t.server)); ready.push(Math.round(t.ready)); kb.push(Math.round(bytes / 1024));
      await p.close();
    }
    rows.push({ path, serverMs: median(server), readyMs: median(ready), kb: median(kb) });
  }

  // App feel: rest a finger on a channel link, then tap. With early loading working this is near instant.
  let tapMs = null;
  if (channel) {
    await page.goto(BASE + "/", { waitUntil: "load" });
    const link = page.locator(`a[href="${channel}"]`).first();
    await link.hover();
    await page.waitForTimeout(1500);
    const t = Date.now();
    await link.click();
    await page.waitForURL("**" + channel);
    await page.waitForLoadState("load");
    tapMs = Date.now() - t;
  }
  await browser.close();

  const over = [];
  for (const r of rows) for (const k of ["serverMs", "readyMs", "kb"]) if (r[k] > BUDGET[k]) over.push(`${r.path} ${k} ${r[k]} (budget ${BUDGET[k]})`);
  if (tapMs != null && tapMs > BUDGET.tapMs) over.push(`tap to channel ${tapMs}ms (budget ${BUDGET.tapMs})`);

  console.log(JSON.stringify({ at: new Date().toISOString(), base: BASE, budget: BUDGET, pages: rows, tapMs, over }, null, 2));
  process.exit(over.length ? 1 : 0);
})().catch((e) => { console.error("speed check failed:", e.message); process.exit(2); });
