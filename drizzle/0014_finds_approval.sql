ALTER TABLE "pieces" ADD COLUMN "kind" text DEFAULT 'piece' NOT NULL;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "source_name" text;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "source_url" text;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "approval" text DEFAULT 'approved' NOT NULL;