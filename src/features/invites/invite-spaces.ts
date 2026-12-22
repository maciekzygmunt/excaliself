import { AsyncLocalStorage } from "node:async_hooks"
import type { SpacePermission } from "@/features/spaces/space-ids"
import { processSingleton } from "@/lib/process-singleton"

/** What an invite gives its member. `spaceIds` null: they join Team. */
export type InviteGrant = {
  spaceIds: string[] | null
  permission: SpacePermission
}

/**
 * An invite's grant, set around its sign-up so the user-create hook
 * (lib/auth.ts) joins only its spaces. Unset: the new member joins Team.
 */
export const inviteSpaces = processSingleton(
  "inviteSpaces",
  () => new AsyncLocalStorage<InviteGrant>(),
)
