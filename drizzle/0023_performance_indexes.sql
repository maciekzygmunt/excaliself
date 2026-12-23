CREATE INDEX "access_tokens_user" ON "access_tokens" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "accounts_user" ON "accounts" USING btree ("userId","providerId");--> statement-breakpoint
CREATE INDEX "comment_threads_open" ON "comment_threads" USING btree ("drawingId") WHERE "comment_threads"."resolvedAt" is null;--> statement-breakpoint
CREATE INDEX "drawings_live_owner" ON "drawings" USING btree ("space","createdBy","updatedAt" DESC NULLS FIRST) WHERE "drawings"."deletedAt" is null;--> statement-breakpoint
CREATE INDEX "drawings_folder" ON "drawings" USING btree ("folderId") WHERE "drawings"."folderId" is not null;--> statement-breakpoint
CREATE INDEX "drawings_trashed" ON "drawings" USING btree ("deletedAt") WHERE "drawings"."deletedAt" is not null;--> statement-breakpoint
CREATE INDEX "drawings_trash_root" ON "drawings" USING btree ("trashRootId") WHERE "drawings"."trashRootId" is not null;--> statement-breakpoint
CREATE INDEX "drawings_plus_id" ON "drawings" USING btree ("excalidrawPlusId") WHERE "drawings"."excalidrawPlusId" is not null;--> statement-breakpoint
CREATE INDEX "folders_live_owner" ON "folders" USING btree ("space","createdBy") WHERE "folders"."deletedAt" is null;--> statement-breakpoint
CREATE INDEX "folders_parent" ON "folders" USING btree ("parentId") WHERE "folders"."parentId" is not null;--> statement-breakpoint
CREATE INDEX "folders_trashed" ON "folders" USING btree ("deletedAt") WHERE "folders"."deletedAt" is not null;--> statement-breakpoint
CREATE INDEX "folders_trash_root" ON "folders" USING btree ("trashRootId") WHERE "folders"."trashRootId" is not null;--> statement-breakpoint
CREATE INDEX "folders_plus_id" ON "folders" USING btree ("excalidrawPlusId") WHERE "folders"."excalidrawPlusId" is not null;--> statement-breakpoint
CREATE INDEX "invites_pending_expiry" ON "invites" USING btree ("expiresAt") WHERE "invites"."usedAt" is null;--> statement-breakpoint
CREATE INDEX "oauth_clients_created" ON "oauth_clients" USING btree ("createdAt");--> statement-breakpoint
CREATE INDEX "oauth_grants_client" ON "oauth_grants" USING btree ("clientId");--> statement-breakpoint
CREATE INDEX "oauth_grants_user" ON "oauth_grants" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "oauth_grants_untraded_expiry" ON "oauth_grants" USING btree ("codeExpiresAt") WHERE "oauth_grants"."refreshTokenHash" is null;--> statement-breakpoint
CREATE INDEX "sessions_user" ON "sessions" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "share_redirects_drawing" ON "share_redirects" USING btree ("drawingId");--> statement-breakpoint
CREATE INDEX "stars_drawing" ON "stars" USING btree ("drawingId");--> statement-breakpoint
DROP INDEX "comment_threads_drawing";--> statement-breakpoint
CREATE INDEX "comment_threads_drawing" ON "comment_threads" USING btree ("drawingId","createdAt");