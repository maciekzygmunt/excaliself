import { useNavigate, useSearch } from "@tanstack/react-router"
import { useState } from "react"
import {
  type BrowseSearch,
  DEFAULT_SORT,
  type GalleryScope,
  type SortOrder,
} from "./browse"

/**
 * The browse toolbar's search, folder filter and sort. They live in the URL, so
 * they survive opening a drawing and going back. Changes replace the history
 * entry: Back leaves the page, it doesn't undo letters.
 */
export function useBrowseSearch() {
  const {
    q = "",
    folder,
    sort = DEFAULT_SORT,
  }: BrowseSearch = useSearch({ strict: false })
  const navigate = useNavigate()

  // The router can lag behind fast typing, so the field shows what was typed
  // until the URL has it.
  const [typed, setTyped] = useState<string | null>(null)
  if (typed === q) setTyped(null)

  const update = (change: BrowseSearch) =>
    navigate({
      to: ".",
      search: (prev) => ({ ...prev, ...change }),
      replace: true,
      resetScroll: false,
    })

  const scope: GalleryScope =
    folder === undefined
      ? "all"
      : folder === "unfiled"
        ? "unfiled"
        : { folderId: folder }

  return {
    query: typed ?? q,
    setQuery: (query: string) => {
      setTyped(query)
      update({ q: query || undefined })
    },
    scope,
    setScope: (next: GalleryScope) =>
      update({
        folder:
          next === "all"
            ? undefined
            : next === "unfiled"
              ? next
              : next.folderId,
      }),
    sort,
    setSort: (next: SortOrder) =>
      update({ sort: next === DEFAULT_SORT ? undefined : next }),
  }
}
