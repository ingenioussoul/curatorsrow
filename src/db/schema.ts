import { relations } from "drizzle-orm";
import { boolean, integer, jsonb, pgTable, text, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";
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
    kind: text("kind", { enum: ["pieces", "homes"] }).notNull().default("pieces"), // homes: inquire only, hidden until the Homes switch is on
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
    // piece: offered through Curators Row. find: something a curator came across and photographed; it has no price.
    kind: text("kind", { enum: ["piece", "find"] }).notNull().default("piece"),
    sourceName: text("source_name"), // who or where it's from, e.g. a shop, a maker, "Private collection"
    // Nothing goes public until an admin approves it; admins' own additions are approved as they're added.
    approval: text("approval", { enum: ["pending", "approved", "declined"] }).notNull().default("approved"),
    priceCents: integer("price_cents"),
    imageUrl: text("image_url").notNull(),
    imageSource: text("image_source"), // the uncropped photo, when the curator has reframed it
    fit: integer("fit").notNull().default(1), // 0 = cut-outs still at the old, smaller size
    photos: jsonb("photos").$type<string[]>().notNull().default([]), // extra photos after the cover, in order
    status: text("status", { enum: ["available", "sold"] }).notNull().default("available"),
    notifiedAt: timestamp("notified_at"), // null = not yet included in a follower digest
    shippingCents: integer("shipping_cents").notNull().default(0), // flat shipping the curator sets; 0 = free
    reservedUntil: timestamp("reserved_until"), // held while a buyer is in checkout (one-of-a-kind pieces)
    // Homes only: where it is, the house in numbers, and the listing agent and broker.
    area: text("area"),
    beds: integer("beds"),
    baths: text("baths"), // "2.5"
    sqft: integer("sqft"),
    listedBy: text("listed_by"),
    listedBroker: text("listed_broker"),
    listedBrokerUrl: text("listed_broker_url"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("pieces_channel_idx").on(t.channelId)],
);

// The capture inbox: a curator's photos waiting for words. Private; adding one to a channel turns it into a find.
export const captures = pgTable(
  "captures",
  {
    id: text("id").primaryKey(),
    curatorId: text("curator_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    imageUrl: text("image_url").notNull(),
    title: text("title").notNull().default(""),
    note: text("note").notNull().default(""), // why they stopped for it
    sourceName: text("source_name").notNull().default(""), // where they saw it
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("captures_curator_idx").on(t.curatorId)],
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

// A curator's Stripe Connect (Express) account. Money goes straight to them; we keep a fee.
export const payoutAccounts = pgTable("payout_accounts", {
  curatorId: text("curator_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  stripeAccountId: text("stripe_account_id").notNull(),
  chargesEnabled: boolean("charges_enabled").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    pieceId: text("piece_id").notNull().references(() => pieces.id, { onDelete: "cascade" }),
    curatorId: text("curator_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    pieceTitle: text("piece_title").notNull(),
    buyerEmail: text("buyer_email"),
    itemCents: integer("item_cents").notNull(),
    shippingCents: integer("shipping_cents").notNull().default(0),
    feeCents: integer("fee_cents").notNull().default(0),
    stripeSessionId: text("stripe_session_id").notNull(),
    shipTo: text("ship_to"), // buyer name + address as text, for the curator
    status: text("status", { enum: ["pending", "paid", "expired", "refunded"] }).notNull().default("pending"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    paidAt: timestamp("paid_at"),
    shippedAt: timestamp("shipped_at"),
    tracking: text("tracking"), // carrier + number, free text, shown to the buyer
    stripePaymentIntent: text("stripe_payment_intent"),
    refundedCents: integer("refunded_cents").notNull().default(0), // running total; the order is "refunded" once it reaches the full amount
    refundedAt: timestamp("refunded_at"),
    refundMode: text("refund_mode", { enum: ["absorb", "recover"] }), // who bore the cost
    refundNote: text("refund_note"),
  },
  (t) => [uniqueIndex("orders_session_uq").on(t.stripeSessionId), index("orders_piece_idx").on(t.pieceId)],
);

// Every piece is sold by invitation: a buyer inquires, the admin sends a private link that holds the piece for them.
export const inquiries = pgTable(
  "inquiries",
  {
    id: text("id").primaryKey(),
    pieceId: text("piece_id").notNull().references(() => pieces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    message: text("message").notNull(),
    status: text("status", { enum: ["new", "invited", "declined", "paid"] }).notNull().default("new"),
    token: text("token"), // the buyer's private purchase link
    heldUntil: timestamp("held_until"),
    invitedAt: timestamp("invited_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("inquiries_token_uq").on(t.token), index("inquiries_piece_idx").on(t.pieceId)],
);

export const channelRelations = relations(channels, ({ many }) => ({ pieces: many(pieces) }));
export const pieceRelations = relations(pieces, ({ one }) => ({
  channel: one(channels, { fields: [pieces.channelId], references: [channels.id] }),
}));

// Site switches the admin flips (e.g. homes = "on").
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
