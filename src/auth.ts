import "dotenv/config";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { magicLink } from "better-auth/plugins";
import { db } from "./db/index.js";
import * as schema from "./db/schema.js";
import { sendMail } from "./mail.js";
import { BASE_URL } from "./config.js";

// Invite-only: no public sign-up. A curator row is created by an invite,
// and the magic link in the invite email is their way in. Sessions last
// ~6 months so nobody is asked to sign in again.
export const auth = betterAuth({
  baseURL: BASE_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema }),
  session: {
    expiresIn: 60 * 60 * 24 * 180,
    updateAge: 60 * 60 * 24 * 7,
  },
  plugins: [
    magicLink({
      disableSignUp: true,
      expiresIn: 60 * 60 * 24 * 7,
      sendMagicLink: async ({ email, url }) => {
        await sendMail(
          email,
          "Your Curators Row link",
          `<p>Open this link to get in. It works on this device for months.</p><p><a href="${url}">${url}</a></p>`,
        );
      },
    }),
  ],
});
