ALTER TABLE "orders" ADD COLUMN "refunded_cents" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE "orders" SET "refunded_cents" = "item_cents" + "shipping_cents" WHERE "status" = 'refunded';
