ALTER TABLE "access_tokens" ADD COLUMN "spaceIds" jsonb;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD COLUMN "spaceIds" jsonb;