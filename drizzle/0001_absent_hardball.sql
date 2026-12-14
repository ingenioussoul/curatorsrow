ALTER TABLE "pieces" ADD COLUMN "notified_at" timestamp;
--> statement-breakpoint
UPDATE "pieces" SET "notified_at" = now() WHERE "notified_at" IS NULL;
