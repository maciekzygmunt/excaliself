import type { Drawing } from "@/features/drawings/queries"
import { findInScene } from "@/features/drawings/search"
import { m } from "@/paraglide/messages"

/** Sort orders offered by the browse toolbar (spec §5.2). */
export type SortOrder = "last-edited" | "date-created" | "name"

export const DEFAULT_SORT: SortOrder = "last-edited"

/** Single source for the dropdown's rows and the trigger's label. */
export const SORT_LABELS: Record<SortOrder, () => string> = {
  "last-edited": m.gallery_sort_last_edited,
  "date-created": m.gallery_sort_date_created,
  name: m.gallery_sort_name,
}

export const SORT_ORDERS = Object.keys(SORT_LABELS) as SortOrder[]

/** All drawings, drawings without a folder, or one folder's drawings. */
export type GalleryScope = "all" | "unfiled" | { folderId: string }

/** The folder a scope narrows to, or null for the all/unfiled scopes. */
export function scopedFolderId(scope: GalleryScope): string | null {
  return typeof scope === "object" ? scope.folderId : null
}

// The cache can hold Dates (fresh from the server fn) or ISO strings
// (rehydrated after SSR serialization) — normalize before sorting.
function timestamp(value: Date | string): number {
  return new Date(value).getTime()
}

const byName = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
})

function nameMatches(drawing: Drawing, needle: string) {
  return drawing.name.toLowerCase().includes(needle)
}

/** Drawings in grid order. While searching, title matches lead scene-text
 * matches; each group keeps the sort order. */
export function sortDrawings(
  drawings: Drawing[],
  sort: SortOrder,
  query = "",
): Drawing[] {
  const needle = query.trim().toLowerCase()
  // Keys are read once per drawing, not once per comparison.
  const keyed = drawings.map((drawing) => ({
    drawing,
    match: needle !== "" && nameMatches(drawing, needle) ? 1 : 0,
    time:
      sort === "name"
        ? 0
        : timestamp(
            sort === "last-edited" ? drawing.updatedAt : drawing.createdAt,
          ),
  }))
  return keyed
    .sort(
      (a, b) =>
        b.match - a.match ||
        (sort === "name"
          ? byName.compare(a.drawing.name, b.drawing.name)
          : b.time - a.time),
    )
    .map(({ drawing }) => drawing)
}

/** On-page grid filter: substring search over the name and the scene's text,
 * composed with a folder scope. */
export function filterDrawings(
  drawings: Drawing[],
  { query, scope }: { query: string; scope: GalleryScope },
): Drawing[] {
  const needle = query.trim().toLowerCase()
  const folderId = scopedFolderId(scope)
  return drawings.filter((drawing) => {
    if (scope === "unfiled" && drawing.folderId !== null) return false
    if (folderId !== null && drawing.folderId !== folderId) return false
    return (
      needle === "" ||
      nameMatches(drawing, needle) ||
      findInScene(drawing, needle) !== null
    )
  })
}
