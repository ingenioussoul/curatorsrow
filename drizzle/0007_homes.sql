CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "kind" text DEFAULT 'pieces' NOT NULL;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "area" text;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "beds" integer;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "baths" text;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "sqft" integer;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "listed_by" text;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "listed_broker" text;--> statement-breakpoint
ALTER TABLE "pieces" ADD COLUMN "listed_broker_url" text;