import { useQuery } from "@tanstack/react-query"
import { useSearch } from "@tanstack/react-router"
import { currentUserQueryOptions } from "@/features/account/queries"
import { PRIVATE_SPACE, type Space } from "./space-ids"

/** Search params of the browse surfaces, Home and All drawings. */
export type SpaceSearch = { space?: Space }

export const validateSpaceSearch = (
  search: Record<string, unknown>,
): SpaceSearch =>
  typeof search.space === "string" && search.space !== ""
    ? { space: search.space }
    : {}

/**
 * The space the member is browsing: the `space` param if they are in it,
 * else Private. Null without shared spaces, which means "no space filter".
 */
export function useBrowsedSpace(): Space | null {
  const { data: user } = useQuery(currentUserQueryOptions())
  const { space = PRIVATE_SPACE } = useSearch({ strict: false })
  if (!user?.sharedSpaces.length) return null
  return user.sharedSpaces.some((shared) => shared.id === space)
    ? space
    : PRIVATE_SPACE
}

/** The rows of the browsed space; every row without shared spaces. */
export function inBrowsedSpace<T extends { space: Space }>(
  rows: T[],
  space: Space | null,
): T[] {
  return space ? rows.filter((row) => row.space === space) : rows
}
