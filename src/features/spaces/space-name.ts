import type { QueryClient } from "@tanstack/react-query"
import { currentUserQueryOptions } from "@/features/account/queries"
import { m } from "@/paraglide/messages"
import type { SharedSpace } from "./shared-spaces"

/** An unrenamed Team shows "Team" in the member's language. */
export const sharedSpaceName = (space: Pick<SharedSpace, "name">) =>
  space.name ?? m.spaces_team()

/** A shared space's name from the cached current user, for toasts. */
export function cachedSpaceName(queryClient: QueryClient, id: string): string {
  const spaces =
    queryClient.getQueryData(currentUserQueryOptions().queryKey)
      ?.sharedSpaces ?? []
  const space = spaces.find((shared) => shared.id === id)
  return space ? sharedSpaceName(space) : m.spaces_team()
}
