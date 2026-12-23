import { queryOptions } from "@tanstack/react-query"
import { keepUnchangedRows } from "@/lib/keep-unchanged-rows"
import { pushed } from "@/lib/polling"
import { getFolders } from "./server"

export type Folder = Awaited<ReturnType<typeof getFolders>>[number]

/** Pushed: teammates' Team folders show up without a reload. */
export const foldersQueryOptions = () =>
  queryOptions({
    queryKey: ["folders"] as const,
    queryFn: () => getFolders(),
    structuralSharing: keepUnchangedRows,
    ...pushed,
  })
