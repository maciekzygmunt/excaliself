import { useQuery } from "@tanstack/react-query"
import { Lock, type LucideIcon, Users } from "lucide-react"
import { useCallback } from "react"
import { currentUserQueryOptions } from "@/features/account/queries"
import type { SharedSpace } from "@/features/spaces/shared-spaces"
import { PRIVATE_SPACE, type Space } from "@/features/spaces/space-ids"
import { sharedSpaceName } from "@/features/spaces/space-name"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { spaceIcon } from "./space-icon"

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

const canEditIn = (spaces: SharedSpace[], space: Space) =>
  spaces.find((shared) => shared.id === space)?.permission !== "view"

/** Whether the member can change what is in a space, not only view it. */
export function useCanEditSpace(): (space: Space) => boolean {
  const spaces = useSharedSpaces()
  return useCallback((space: Space) => canEditIn(spaces, space), [spaces])
}

/**
 * Where a row in `source` can move: any shared space the member can edit in
 * but its own, never Private. Nowhere from a space they can only view.
 */
export const moveTargets = (spaces: SharedSpace[], source: Space) =>
  canEditIn(spaces, source)
    ? spaces.filter(
        (space) => space.id !== source && space.permission === "edit",
      )
    : []

/** The longest space name a menu or the selection bar has room for. */
const MOVE_LABEL_NAME_MAX = 12

/**
 * The menu label for a move out of `source`: the space's name when there is
 * one and it is short; the confirm names it in full. Null when there is nowhere
 * to move, or no one source (a selection across spaces), so no entry point
 * shows.
 */
export function useMoveLabel(source: Space | undefined): string | null {
  const spaces = useSharedSpaces()
  if (source === undefined) return null
  const targets = moveTargets(spaces, source)
  if (targets.length === 0) return null
  const name = targets.length === 1 ? sharedSpaceName(targets[0]) : null
  return name && name.length <= MOVE_LABEL_NAME_MAX
    ? m.move_to_space({ space: name })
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
      // Only Team can be missing from the list (a solo instance).
      return found
        ? { label: sharedSpaceName(found), icon: spaceIcon(found) }
        : { label: m.spaces_team(), icon: Users }
    },
    [spaces],
  )
}

/**
 * Which space a search result lives in. Meta text, inheriting its color. A long
 * name is cut at half the width, which leaves room for the result's own.
 */
export function SpaceLabel({
  space,
  className,
}: {
  space: Space
  className?: string
}) {
  const { label, icon: Icon } = useSpaceInfo()(space)
  return (
    <span
      className={cn("flex max-w-1/2 shrink-0 items-center gap-1", className)}
    >
      <Icon aria-hidden className="h-3 w-3 shrink-0" strokeWidth={2.25} />
      <span title={label} className="truncate">
        {label}
      </span>
    </span>
  )
}
