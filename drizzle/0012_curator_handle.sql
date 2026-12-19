ALTER TABLE "user" ADD COLUMN "handle" text;--> statement-breakpoint
CREATE UNIQUE INDEX "user_handle_uq" ON "user" ("handle");