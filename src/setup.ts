import { migrate } from "drizzle-orm/node-postgres/migrator";
import { randomUUID } from "node:crypto";
import { db } from "./db/index.js";
import { user } from "./db/schema.js";

// Runs on every boot: apply any new migrations, and make sure every
// ADMIN_EMAILS address has a user row (sign-up is disabled, so it must exist).
export async function setupDatabase(adminEmails: string[]) {
  try {
    await migrate(db, { migrationsFolder: "./drizzle" });
    for (const email of adminEmails) {
      await db.insert(user).values({
        id: randomUUID(), name: email.split("@")[0], email, emailVerified: true,
      }).onConflictDoNothing();
    }
    console.log(`Database ready (${adminEmails.length} admin${adminEmails.length === 1 ? "" : "s"})`);
  } catch (e) {
    // Don't crash-loop: stay up so /healthz can say what's wrong.
    console.error("Database setup failed:", (e as Error).message);
  }
}
