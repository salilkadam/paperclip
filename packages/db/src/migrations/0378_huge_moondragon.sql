CREATE TABLE "social_post_content" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"social_account_id" text NOT NULL,
	"content_hash" text NOT NULL,
	"remote_post_id" text,
	"duplicate_of" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "social_post_content" ADD CONSTRAINT "social_post_content_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "social_post_content_account_hash_uq" ON "social_post_content" USING btree ("company_id","social_account_id","content_hash");--> statement-breakpoint
CREATE INDEX "social_post_content_remote_post_idx" ON "social_post_content" USING btree ("company_id","remote_post_id");