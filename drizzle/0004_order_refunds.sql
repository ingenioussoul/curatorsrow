ALTER TABLE "orders" ADD COLUMN "stripe_payment_intent" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "refunded_at" timestamp;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "refund_mode" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "refund_note" text;