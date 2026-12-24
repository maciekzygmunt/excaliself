import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  ChevronRight,
  Folder as FolderIcon,
  FolderPlus,
  LayoutGrid,
  Plus,
} from "lucide-react"
import { useEffect, useMemo } from "react"
import { BrowseToolbar } from "@/components/drawing-gallery/BrowseToolbar"
import { filterDrawings } from "@/components/drawing-gallery/browse"
import { DrawingGallery } from "@/components/drawing-gallery/DrawingGallery"
import {
  FolderEmpty,
  NoMatches,
  QuietLine,
} from "@/components/drawing-gallery/GalleryEmpty"
import { useBrowseSearch } from "@/components/drawing-gallery/use-browse-search"
import { useCanEditSpace, useSpaceInfo } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import { FileDropZone } from "@/features/drawings/file-drop"
import { useTrashDrawing } from "@/features/drawings/mutations"
import { type Drawing, drawingsQueryOptions } from "@/features/drawings/queries"
import { type Folder, foldersQueryOptions } from "@/features/folders/queries"
import { collectFolderSubtreeIds } from "@/features/folders/subtree"
import { useDocumentTitle } from "@/lib/document-title"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useActiveSpace } from "./ActiveSpace"
import { useCreateDialog } from "./CreateDialog"
import { useMoveToSpaceDialog } from "./MoveToSpaceDialog"

// The folder page (spec §5.3): the folder's path, its subfolders as tiles, and
// the same grid and toolbar as /drawings, with the chip row hidden and no
// folder attribution on cards (the scope is the page itself).
export function FolderPage({ folderId }: { folderId: string }) {
  const { data: drawings = [], isPending } = useQuery(drawingsQueryOptions())
  const { data: folders = [] } = useQuery(foldersQueryOptions())
  const { openCreateDrawingDialog, openCreateFolderDialog } = useCreateDialog()
  const trashDrawing = useTrashDrawing()
  const { requestMoveToSpace } = useMoveToSpaceDialog()
  const navigate = useNavigate()
  const canEditSpace = useCanEditSpace()
  const { activeSpace } = useActiveSpace()

  const folder = folders.find((candidate) => candidate.id === folderId)

  // The route loader guards entry; this covers the folder being deleted
  // (e.g. from the sidebar) while the page is open — land on its space's
  // /drawings, never an error screen.
  useEffect(() => {
    if (!folder)
      navigate({
        to: "/drawings",
        search: activeSpace ? { space: activeSpace } : undefined,
      })
  }, [folder, activeSpace, navigate])

  useDocumentTitle(folder?.name ?? null, { chrome: true })

  const { query, setQuery, sort, setSort } = useBrowseSearch()

  const scope = useMemo(() => ({ folderId }), [folderId])
  const filtered = useMemo(
    () => filterDrawings(drawings, { query, scope }),
    [drawings, query, scope],
  )

  const { path, subfolders } = useMemo(
    () => folderContext(folderId, folders, drawings),
    [folderId, folders, drawings],
  )

  if (!folder) return null
  const canEdit = canEditSpace(folder.space)

  // Tier-2 “This folder is empty” owns a folder with nothing in it; the
  // toolbar only appears once there is something to search or sort, or a
  // restored search to clear.
  const hasFolderDrawings = drawings.some(
    (drawing) => drawing.folderId === folderId,
  )
  const trimmedQuery = query.trim()

  return (
    <FileDropZone
      target={canEdit ? { folderId: folder.id, space: folder.space } : null}
      className="h-full overflow-y-auto"
    >
      <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col px-6 pt-14 pb-6 md:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-5">
          <FolderPath folder={folder} path={path} />
          {canEdit && (
            <div className="flex shrink-0 gap-2">
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() =>
                  openCreateFolderDialog({ id: folder.id, name: folder.name })
                }
              >
                <FolderPlus className="size-4" />
                {m.sidebar_new_folder()}
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  openCreateDrawingDialog({ id: folder.id, name: folder.name })
                }
              >
                <Plus className="size-4 text-iris" strokeWidth={2.5} />
                {m.sidebar_new_drawing()}
              </Button>
            </div>
          )}
        </div>

        {(hasFolderDrawings || query !== "") && (
          <div className="pb-5">
            <BrowseToolbar
              query={query}
              onQueryChange={setQuery}
              sort={sort}
              onSortChange={setSort}
            />
          </div>
        )}

        {subfolders.length > 0 && trimmedQuery === "" && (
          <ul
            aria-label={m.folder_subfolders()}
            className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3 pb-6"
          >
            {subfolders.map(({ folder: subfolder, count }) => (
              <li key={subfolder.id}>
                <FolderTile folder={subfolder} count={count} />
              </li>
            ))}
          </ul>
        )}

        <DrawingGallery
          drawings={filtered}
          isPending={isPending}
          sort={sort}
          query={query}
          loadingLabel={m.gallery_loading()}
          onTrash={trashDrawing}
          onMoveToSpace={requestMoveToSpace}
          selectable
          empty={
            trimmedQuery !== "" ? (
              <NoMatches query={trimmedQuery} />
            ) : subfolders.length > 0 ? (
              <QuietLine>{m.folder_only_subfolders()}</QuietLine>
            ) : (
              <FolderEmpty
                folder={folder}
                onCreateInFolder={
                  canEdit
                    ? ({ id, name }) => openCreateDrawingDialog({ id, name })
                    : null
                }
              />
            )
          }
        />
      </div>
    </FileDropZone>
  )
}

/** The folders above this one, top first, and the ones right inside it. */
function folderContext(id: string, folders: Folder[], drawings: Drawing[]) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const path: Folder[] = []
  let parent = byId.get(byId.get(id)?.parentId ?? "")
  while (parent && !path.includes(parent)) {
    path.unshift(parent)
    parent = byId.get(parent.parentId ?? "")
  }
  const subfolders = folders
    .filter((folder) => folder.parentId === id)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((folder) => {
      // Everything under it, so a folder of folders doesn't look empty.
      const subtree = collectFolderSubtreeIds(folders, folder.id)
      const count = drawings.filter(
        ({ folderId }) => folderId && subtree.has(folderId),
      ).length
      return { folder, count }
    })
  return { path, subfolders }
}

const CRUMB =
  "truncate rounded-md px-1.5 py-1 text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"

function FolderPath({ folder, path }: { folder: Folder; path: Folder[] }) {
  const { activeSpace } = useActiveSpace()
  const space = useSpaceInfo()(folder.space)
  // Without shared spaces the app never names one.
  const root = activeSpace
    ? space
    : { label: m.sidebar_all_drawings(), icon: LayoutGrid }
  const separator = (
    <ChevronRight
      aria-hidden
      className="size-3.5 shrink-0 text-muted-foreground/50"
    />
  )
  return (
    <nav aria-label={m.folder_path()} className="-ml-1.5 min-w-0">
      <ol className="flex min-w-0 items-center text-sm">
        <li className="flex shrink-0 items-center">
          <Link
            to="/drawings"
            search={activeSpace ? { space: folder.space } : undefined}
            className={cn(CRUMB, "flex items-center gap-1.5")}
          >
            <root.icon aria-hidden className="size-3.5" />
            {root.label}
          </Link>
        </li>
        {path.map((parent) => (
          <li key={parent.id} className="flex min-w-0 items-center">
            {separator}
            <Link to="/folder/$id" params={{ id: parent.id }} className={CRUMB}>
              {parent.name}
            </Link>
          </li>
        ))}
        <li className="flex min-w-0 items-center">
          {separator}
          <h1 className="truncate px-1.5 font-semibold tracking-[-0.01em] text-foreground">
            {folder.name}
          </h1>
        </li>
      </ol>
    </nav>
  )
}

function FolderTile({ folder, count }: { folder: Folder; count: number }) {
  return (
    <Link
      to="/folder/$id"
      params={{ id: folder.id }}
      className="flex h-14 items-center gap-3 rounded-card border border-card-border bg-gradient-to-b from-card-from to-card-to px-3.5 shadow-card outline-none transition-[box-shadow,border-color,scale] duration-150 hover:border-card-border-hover hover:shadow-card-hover focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] motion-reduce:transition-none"
    >
      <FolderIcon
        aria-hidden
        className="size-5 shrink-0 fill-iris/70 text-iris"
      />
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium text-foreground">
          {folder.name}
        </span>
        <span className="block text-xs text-muted-foreground tabular-nums">
          {count === 0 ? m.folder_tile_empty() : m.count_drawings({ count })}
        </span>
      </span>
    </Link>
  )
}
