ALTER TABLE "invites" ADD COLUMN "permission" text DEFAULT 'edit' NOT NULL;--> statement-breakpoint
ALTER TABLE "space_members" ADD COLUMN "permission" text DEFAULT 'edit' NOT NULL;