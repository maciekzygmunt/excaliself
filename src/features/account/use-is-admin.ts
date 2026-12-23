import { useQuery } from "@tanstack/react-query"
import { currentUserQueryOptions } from "./queries"

/** For admin-only chrome. Follows a promotion or demotion live (issue #65). */
export function useIsAdmin(): boolean {
  const { data = false } = useQuery({
    ...currentUserQueryOptions(),
    select: (user) => user.role === "admin",
  })
  return data
}
