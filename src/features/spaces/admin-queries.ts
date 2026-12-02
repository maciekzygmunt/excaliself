import { queryOptions } from "@tanstack/react-query"
import { listSpaces } from "./admin-server"

export type AdminSpace = Awaited<ReturnType<typeof listSpaces>>[number]

/** Admin only: every shared space, with members and how much it holds. */
export const adminSpacesQueryOptions = () =>
  queryOptions({
    queryKey: ["admin", "spaces"] as const,
    queryFn: () => listSpaces(),
  })
