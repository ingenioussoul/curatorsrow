ALTER TABLE "pieces" ADD COLUMN "fit" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pieces" ALTER COLUMN "fit" SET DEFAULT 1;