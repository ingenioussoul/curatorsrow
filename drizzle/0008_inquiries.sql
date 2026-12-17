CREATE TABLE "inquiries" (
	"id" text PRIMARY KEY NOT NULL,
	"piece_id" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"message" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"token" text,
	"held_until" timestamp,
	"invited_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_piece_id_pieces_id_fk" FOREIGN KEY ("piece_id") REFERENCES "public"."pieces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inquiries_token_uq" ON "inquiries" USING btree ("token");--> statement-breakpoint
CREATE INDEX "inquiries_piece_idx" ON "inquiries" USING btree ("piece_id");
