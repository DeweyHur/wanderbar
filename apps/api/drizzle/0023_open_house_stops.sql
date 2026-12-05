ALTER TYPE "public"."place_type" ADD VALUE 'home';--> statement-breakpoint
ALTER TABLE "plan_stops" ADD COLUMN "listing_url" text DEFAULT '' NOT NULL;