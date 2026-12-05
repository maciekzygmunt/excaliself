import { AsyncLocalStorage } from "node:async_hooks"
import { processSingleton } from "@/lib/process-singleton"

/**
 * The spaces a space invite names, set around its sign-up so the user-create
 * hook (lib/auth.ts) joins only them. Unset: the new member joins Team.
 */
export const inviteSpaces = processSingleton(
  "inviteSpaces",
  () => new AsyncLocalStorage<string[]>(),
)
