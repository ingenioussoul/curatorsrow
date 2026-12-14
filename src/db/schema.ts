import { relations } from "drizzle-orm";
import { integer, pgTable, text, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";
import { user } from "./auth-schema.js";

export * from "./auth-schema.js";

// A curator is a Better Auth `user` (created by invite only).
// A channel is a curator's collection of pieces, Are.na style.
export const channels = pgTable(
  "channels",
  {
    id: text("id").primaryKey(),
    curatorId: text("curator_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("channels_slug_uq").on(t.slug), index("channels_curator_idx").on(t.curatorId)],
);

export const pieces = pgTable(
  "pieces",
  {
    id: text("id").primaryKey(),
    channelId: text("channel_id").notNull().references(() => channels.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    priceCents: integer("price_cents"),
    imageUrl: text("image_url").notNull(),
    status: text("status", { enum: ["available", "sold"] }).notNull().default("available"),
    notifiedAt: timestamp("notified_at"), // null = not yet included in a follower digest
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("pieces_channel_idx").on(t.channelId)],
);

// Followers have no account: an email, confirmed by a one-click link.
export const followers = pgTable(
  "followers",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    channelId: text("channel_id").notNull().references(() => channels.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    confirmedAt: timestamp("confirmed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("followers_email_channel_uq").on(t.email, t.channelId), uniqueIndex("followers_token_uq").on(t.token)],
);

export const channelRelations = relations(channels, ({ many }) => ({ pieces: many(pieces) }));
export const pieceRelations = relations(pieces, ({ one }) => ({
  channel: one(channels, { fields: [pieces.channelId], references: [channels.id] }),
}));
