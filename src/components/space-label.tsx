import { useQuery } from "@tanstack/react-query"
import { Building2, Lock, type LucideIcon, Users } from "lucide-react"
import { useCallback } from "react"
import { currentUserQueryOptions } from "@/features/account/queries"
import type { SharedSpace } from "@/features/spaces/shared-spaces"
import {
  PRIVATE_SPACE,
  type Space,
  TEAM_SPACE,
} from "@/features/spaces/space-ids"
import { sharedSpaceName } from "@/features/spaces/space-name"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

const NO_SPACES: SharedSpace[] = []

/** The member's shared spaces, Team first. Empty: no space switch. */
export function useSharedSpaces(): SharedSpace[] {
  const { data } = useQuery({
    ...currentUserQueryOptions(),
    select: (user) => user.sharedSpaces,
  })
  return data ?? NO_SPACES
}

export { sharedSpaceName }

/** The menu label for a Private → shared move: the space's name when there is one. */
export function useMoveLabel(): string {
  const spaces = useSharedSpaces()
  return spaces.length === 1
    ? m.move_to_space({ space: sharedSpaceName(spaces[0]) })
    : m.move_to_a_space()
}

export type SpaceInfo = { label: string; icon: LucideIcon }

/** Each space's name and icon, shared by the space switch and labels. */
export function useSpaceInfo(): (space: Space) => SpaceInfo {
  const spaces = useSharedSpaces()
  return useCallback(
    (space: Space) => {
      if (space === PRIVATE_SPACE)
        return { label: m.spaces_private(), icon: Lock }
      const found = spaces.find((shared) => shared.id === space)
      return {
        // Only Team can be hidden from the list (a solo instance).
        label: found ? sharedSpaceName(found) : m.spaces_team(),
        icon: space === TEAM_SPACE ? Users : Building2,
      }
    },
    [spaces],
  )
}

/** Which space a search result lives in. Meta text, inheriting its color. */
export function SpaceLabel({
  space,
  className,
}: {
  space: Space
  className?: string
}) {
  const { label, icon: Icon } = useSpaceInfo()(space)
  return (
    <span className={cn("flex shrink-0 items-center gap-1", className)}>
      <Icon aria-hidden className="h-3 w-3" strokeWidth={2.25} />
      {label}
    </span>
  )
}
