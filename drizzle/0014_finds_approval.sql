ALTER TABLE "pieces" ADD COLUMN "kind" text DEFAULT 'piece' NOT NULL;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "source_name" text;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "approval" text DEFAULT 'approved' NOT NULL;--> statement-breakpoint
CREATE TABLE "captures" (
	"id" text PRIMARY KEY NOT NULL,
	"curator_id" text NOT NULL,
	"image_url" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"source_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "captures" ADD CONSTRAINT "captures_curator_id_user_id_fk" FOREIGN KEY ("curator_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "captures_curator_idx" ON "captures" USING btree ("curator_id");
