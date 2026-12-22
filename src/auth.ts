import "dotenv/config";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins";
import { db } from "./db/index.js";
import * as schema from "./db/schema.js";
import { sendMail } from "./mail.js";
import { button, emailShell, p } from "./emailTemplate.js";
import { esc } from "./views.js";
import { BASE_URL } from "./config.js";
import { eq } from "drizzle-orm";

// When the admin texts an invite instead of emailing it, the invite route
// registers the email here and gets the link back; no email is sent.
export const linkCatchers = new Map<string, (url: string) => void>();

// Invite-only: no public sign-up. A curator row is created by an invite,
// and the magic link in the invite email is their way in. Sessions last
// ~6 months so nobody is asked to sign in again.
export const auth = betterAuth({
  baseURL: BASE_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema }),
  user: { additionalFields: { partner: { type: "boolean", input: false, defaultValue: false } } },
  session: {
    expiresIn: 60 * 60 * 24 * 180,
    updateAge: 60 * 60 * 24 * 7,
  },
  plugins: [
    magicLink({
      disableSignUp: true,
      expiresIn: 60 * 60 * 24 * 7,
      sendMagicLink: async ({ email, url: verifyUrl }) => {
        // Send people to our own page first; see /signin/open.
        const v = new URL(verifyUrl);
        // First sign-in (the invite): the link opens the welcome page, and the email asks them to save our address.
        const [who] = await db.select({ verified: schema.user.emailVerified, partner: schema.user.partner }).from(schema.user).where(eq(schema.user.email, email));
        const firstTime = !who?.verified;
        const url = `${BASE_URL}/signin/open?token=${encodeURIComponent(v.searchParams.get("token") ?? "")}&next=${encodeURIComponent(v.searchParams.get("callbackURL") ?? "/me")}${firstTime ? "&welcome=1" : ""}`;
        const newPartner = firstTime && !!who?.partner;
        const catcher = linkCatchers.get(email);
        if (catcher) return catcher(url);
        await sendMail(
          email,
          newPartner ? "Your profile on Curators Row" : "Your Curators Row link",
          emailShell({
            preview: newPartner ? "You're in our directory. Your profile is yours to keep up to date." : "Your sign-in link for Curators Row",
            heading: newPartner ? "Your profile on Curators Row" : "Your sign-in link",
            body: (newPartner ? p("We recommend you to the curators on Curators Row. Your profile is what they see when they look you up: your photo or logo, what to call you for, and how to reach you. You can now keep it up to date yourself.") : "")
              + p("Open Curators Row with the button below. It keeps you signed in on this device for months, so you won't need another link.") + button("Open Curators Row", url)
              + (firstTime && !newPartner ? p("One small thing: add hello@curatorsrow.com to your contacts, so the email telling you a piece has sold reaches your inbox.") : "")
              + p(`<span style="font-size:14px;color:#7b775f">Button not working? Paste this into your browser:<br>${esc(url)}</span>`),
            footer: "You're getting this because a Curators Row invite or sign-in was requested for this address. If that wasn't you, you can ignore this email.",
          }),
        );
      },
    }),
  ],
});
