CREATE TABLE "space_members" (
	"spaceId" text NOT NULL,
	"userId" text NOT NULL,
	CONSTRAINT "space_members_spaceId_userId_pk" PRIMARY KEY("spaceId","userId")
);
--> statement-breakpoint
CREATE TABLE "spaces" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"icon" text,
	"createdAt" timestamp NOT NULL,
	CONSTRAINT "spaces_named_unless_team" CHECK ("spaces"."id" = 'team' OR "spaces"."name" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "drawings" DROP CONSTRAINT "drawings_creator_unless_team";--> statement-breakpoint
ALTER TABLE "folders" DROP CONSTRAINT "folders_creator_unless_team";--> statement-breakpoint
ALTER TABLE "invites" ADD COLUMN "spaceIds" jsonb;--> statement-breakpoint
ALTER TABLE "space_members" ADD CONSTRAINT "space_members_spaceId_spaces_id_fk" FOREIGN KEY ("spaceId") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_members" ADD CONSTRAINT "space_members_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "space_members_user" ON "space_members" USING btree ("userId");--> statement-breakpoint
ALTER TABLE "drawings" ADD CONSTRAINT "drawings_creator_unless_shared" CHECK ("drawings"."space" <> 'private' OR "drawings"."createdBy" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "folders" ADD CONSTRAINT "folders_creator_unless_shared" CHECK ("folders"."space" <> 'private' OR "folders"."createdBy" IS NOT NULL);--> statement-breakpoint
INSERT INTO "spaces" ("id", "name", "createdAt") VALUES ('team', NULL, now());--> statement-breakpoint
INSERT INTO "space_members" ("spaceId", "userId") SELECT 'team', "id" FROM "users";
