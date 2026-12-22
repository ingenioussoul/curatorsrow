ALTER TABLE "user" ADD COLUMN "partner" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "user_id" text UNIQUE REFERENCES "user"("id") ON DELETE SET NULL;
