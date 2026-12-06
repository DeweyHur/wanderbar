ALTER TYPE "public"."place_type" ADD VALUE 'home';--> statement-breakpoint
ALTER TABLE "plan_stops" ADD COLUMN "listing_url" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Open houses moved into the route ("home" places): the separate real-estate groups go (everything in them cascades).
DELETE FROM "groups" WHERE "module" = 'realestate';
