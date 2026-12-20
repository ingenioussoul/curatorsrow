import Stripe from "stripe";

// Stripe Connect: buyers pay on our platform, the curator's connected account receives the money,
// and we keep PLATFORM_FEE_PERCENT. Keys come from Railway variables, never from code.
export const stripeReady = !!process.env.STRIPE_SECRET_KEY;
// Test (sandbox) keys start with sk_test_ or rk_test_. Test-data cleanup is only allowed in this mode.
export const stripeTestMode = /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY || "");
export const webhookReady = !!process.env.STRIPE_WEBHOOK_SECRET;
export const FEE_PERCENT = Math.min(50, Math.max(0, Number(process.env.PLATFORM_FEE_PERCENT ?? 25) || 0));

// STRIPE_API_BASE is only for tests against a local fake Stripe; never set it in production.
const base = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;
export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || "sk_test_missing",
  base ? { host: base.hostname, port: base.port || undefined, protocol: base.protocol.replace(":", "") as "http" | "https" } : {});

export const feeFor = (pieceCents: number) => Math.round((pieceCents * FEE_PERCENT) / 100); // on the piece price only; the curator keeps all of shipping
export const RESERVE_MINUTES = 31; // a checkout session lives 30 minutes; the hold outlasts it by a minute
