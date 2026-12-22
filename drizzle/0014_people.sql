CREATE TABLE "people" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"note" text,
	"website" text,
	"email" text,
	"phone" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
INSERT INTO "people" ("id", "name", "kind", "note", "website", "created_at") VALUES
	('00000000-0000-4000-8000-000000000001', 'Lugg', 'Shipping', 'Local pieces. Pickup and delivery across Dallas–Fort Worth.', 'https://lugg.com', now()),
	('00000000-0000-4000-8000-000000000002', 'The Art of Moving', 'Shipping', 'Larger or fragile furniture.', NULL, now() + interval '1 second'),
	('00000000-0000-4000-8000-000000000003', 'JV Chandelier Services', 'Shipping', 'Chandeliers and lighting.', NULL, now() + interval '2 seconds');
