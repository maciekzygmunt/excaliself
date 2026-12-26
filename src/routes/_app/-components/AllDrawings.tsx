import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"
import { BrowseToolbar } from "@/components/drawing-gallery/BrowseToolbar"
import {
  filterDrawings,
  type GalleryScope,
  scopedFolderId,
} from "@/components/drawing-gallery/browse"
import { DrawingGallery } from "@/components/drawing-gallery/DrawingGallery"
import {
  FolderEmpty,
  NoMatches,
  QuietLine,
  TeamEmpty,
} from "@/components/drawing-gallery/GalleryEmpty"
import { useBrowseSearch } from "@/components/drawing-gallery/use-browse-search"
import { IllustratedEmptyState } from "@/components/illustrated-empty-state"
import { useCanEditSpace, useSpaceInfo } from "@/components/space-label"
import { useTrashDrawing } from "@/features/drawings/mutations"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import type { Folder } from "@/features/folders/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { inBrowsedSpace, useBrowsedSpace } from "@/features/spaces/browse"
import { isSharedSpace, PRIVATE_SPACE } from "@/features/spaces/space-ids"
import { useDocumentTitle } from "@/lib/document-title"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useCreateDialog } from "./CreateDialog"
import { FolderFilter } from "./FolderFilter"
import { useMoveToSpaceDialog } from "./MoveToSpaceDialog"
import { PageTitle, PHONE_PAGE_CLASS } from "./PageTitle"

// The browse surface: every drawing of the browsed space, in Home's card
// language, under the toolbar (on-page search, folder filter, sort — spec §5.2).
// Search reaches past the space into both.
export function AllDrawings({ isAdmin }: { isAdmin: boolean }) {
  const space = useBrowsedSpace()
  const { data: allDrawings = [], isPending } = useQuery(drawingsQueryOptions())
  const { data: allFolders = [] } = useQuery(foldersQueryOptions())
  const drawings = useMemo(
    () => inBrowsedSpace(allDrawings, space),
    [allDrawings, space],
  )
  const folders = useMemo(
    () => inBrowsedSpace(allFolders, space),
    [allFolders, space],
  )
  const { openCreateDrawingDialog } = useCreateDialog()
  const trashDrawing = useTrashDrawing()
  const { requestMoveToSpace } = useMoveToSpaceDialog()
  const spaceInfo = useSpaceInfo()
  const canEdit = useCanEditSpace()(space ?? PRIVATE_SPACE)
  useDocumentTitle(m.sidebar_all_drawings(), { chrome: true })

  const { query, setQuery, scope, setScope, sort, setSort } = useBrowseSearch()

  // The scoped folder can be deleted from the sidebar while we hold its id, and
  // a space without folders has no filter — fall back to the All view instead of
  // filtering on a scope the toolbar can't show.
  const scopedId = scopedFolderId(scope)
  const liveScope: GalleryScope =
    folders.length === 0 ||
    (scopedId !== null && !folders.some((folder) => folder.id === scopedId))
      ? "all"
      : scope

  // A query searches both spaces, whatever the page's space (story 9); the
  // folder filter still narrows it. Clearing it returns to the space's grid.
  const searchesBothSpaces = space !== null && query.trim() !== ""
  const filtered = useMemo(
    () =>
      filterDrawings(searchesBothSpaces ? allDrawings : drawings, {
        query,
        scope: liveScope,
      }),
    [searchesBothSpaces, allDrawings, drawings, query, liveScope],
  )

  // Search reaches every space, so an empty space keeps the toolbar while there
  // is something to find or a query to clear.
  const showToolbar = allDrawings.length > 0 || query !== ""
  // A grid emptied by the toolbar's filters gets the quiet tier-2 line; an empty
  // space gets its own empty state (spec §5.10).
  const isFiltered =
    showToolbar &&
    (drawings.length > 0 || query.trim() !== "" || liveScope !== "all")

  return (
    <div className="h-full overflow-y-auto">
      <div
        className={cn(
          "mx-auto flex min-h-full w-full max-w-6xl flex-col px-6 py-8",
          PHONE_PAGE_CLASS,
        )}
      >
        <PageTitle space={space} className="pb-4 md:pb-5">
          {m.sidebar_all_drawings()}
        </PageTitle>

        {showToolbar && (
          <div className="pb-5">
            <BrowseToolbar
              query={query}
              onQueryChange={setQuery}
              folderFilter={
                folders.length > 0 && (
                  <FolderFilter
                    folders={folders}
                    scope={liveScope}
                    onScopeChange={setScope}
                  />
                )
              }
              sort={sort}
              onSortChange={setSort}
            />
          </div>
        )}

        <DrawingGallery
          drawings={filtered}
          // Attribution only in the All view — a scoped grid repeats one
          // folder. Every space's folders, for matches from the other one.
          folders={liveScope === "all" ? allFolders : undefined}
          isPending={isPending}
          sort={sort}
          query={query}
          spaceLabels={searchesBothSpaces}
          loadingLabel={m.gallery_loading()}
          onTrash={trashDrawing}
          onMoveToSpace={requestMoveToSpace}
          selectable
          empty={
            isFiltered ? (
              <FilteredEmpty
                query={query}
                scope={liveScope}
                folders={folders}
                onCreateInFolder={
                  canEdit
                    ? ({ id, name }) => openCreateDrawingDialog({ id, name })
                    : null
                }
              />
            ) : space && isSharedSpace(space) ? (
              <div className="wrap-anywhere">
                <TeamEmpty
                  space={spaceInfo(space).label}
                  onCreate={canEdit ? openCreateDrawingDialog : null}
                />
              </div>
            ) : (
              <IllustratedEmptyState
                isAdmin={isAdmin}
                onCreate={openCreateDrawingDialog}
              />
            )
          }
        />
      </div>
    </div>
  )
}

// Tier-2 empty state: one quiet line + contextual action, no illustration
// (spec §5.10).
function FilteredEmpty({
  query,
  scope,
  folders,
  onCreateInFolder,
}: {
  query: string
  scope: GalleryScope
  folders: Folder[]
  onCreateInFolder: ((folder: Folder) => void) | null
}) {
  const trimmed = query.trim()
  if (trimmed !== "") {
    return <NoMatches query={trimmed} />
  }
  if (scope === "unfiled") {
    return <QuietLine>{m.gallery_unfiled_empty()}</QuietLine>
  }

  return (
    <FolderEmpty
      folder={folders.find((f) => f.id === scopedFolderId(scope))}
      onCreateInFolder={onCreateInFolder}
    />
  )
}
