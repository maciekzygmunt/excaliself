import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  ChevronRight,
  Folder as FolderIcon,
  FolderPlus,
  LayoutGrid,
  Plus,
} from "lucide-react"
import { useEffect, useMemo, useRef } from "react"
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
import { PHONE_PAGE_CLASS, PHONE_TITLE_CLASS } from "./PageTitle"

// The folder page (spec §5.3): the folder's path, its subfolders as tiles, and
// the same grid and toolbar as /drawings, without the folder filter or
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
      <div
        className={cn(
          "mx-auto flex min-h-full w-full max-w-6xl flex-col px-6 pt-6.5 pb-6",
          PHONE_PAGE_CLASS,
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-4 md:pb-5">
          <FolderPath folder={folder} path={path} />
          {canEdit && (
            // Phones have both in the PhoneHeader.
            <div className="flex shrink-0 gap-2 max-md:hidden">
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
  "truncate rounded-md px-1.5 py-1 text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-w-60 max-md:py-3 max-md:leading-5 pointer-coarse:py-3 pointer-coarse:leading-5"

/**
 * The path to the folder, then its name. One row on desktop. On phones the name
 * is the large page title, under a path that scrolls sideways.
 *
 * On desktop a long path is shortened. The folder's own name keeps up to half
 * the row.
 */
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
  // The nearest folders matter most, so a long path starts at its end.
  const listRef = useRef<HTMLOListElement>(null)
  useEffect(() => {
    if (listRef.current)
      listRef.current.scrollLeft = listRef.current.scrollWidth
  }, [])
  return (
    // Clear of a collapsed sidebar's reopen button, until the page is wide
    // enough to leave it the corner.
    <div className="min-w-0 text-sm max-md:w-full md:-ml-1.5 md:flex md:grow md:min-h-8 md:items-center pointer-coarse:md:-my-1.5 md:max-xl:group-has-[[data-collapsible=offcanvas]]/sidebar-wrapper:pl-6">
      <nav
        aria-label={m.folder_path()}
        className="max-md:-mx-4 md:contents pointer-coarse:max-md:relative"
      >
        <ol
          ref={listRef}
          className={cn(
            "flex items-center max-md:overflow-x-auto max-md:overscroll-x-contain max-md:px-2.5 max-md:text-[13px] max-md:whitespace-nowrap max-md:[scrollbar-width:none] md:contents",
            path.length > 1 &&
              "max-md:mask-[linear-gradient(90deg,transparent,#000_32px)]",
          )}
        >
          {/* At least its icon. */}
          <li className="flex min-w-6.5 items-center max-md:shrink-0">
            <Link
              to="/drawings"
              title={root.label}
              search={activeSpace ? { space: folder.space } : undefined}
              className={cn(CRUMB, "flex items-center gap-1.5")}
            >
              <root.icon aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{root.label}</span>
            </Link>
          </li>
          {path.map((parent) => (
            <li
              key={parent.id}
              className="flex min-w-0 items-center max-md:shrink-0"
            >
              {separator}
              <Link
                to="/folder/$id"
                params={{ id: parent.id }}
                title={parent.name}
                className={CRUMB}
              >
                {parent.name}
              </Link>
            </li>
          ))}
        </ol>
      </nav>
      <div
        className={cn(
          "flex min-w-0 items-center max-md:-mt-1.5",
          path.length > 0 && "md:max-w-1/2 md:shrink-0",
        )}
      >
        <span className="max-md:hidden">{separator}</span>
        <h1
          title={folder.name}
          className={cn(
            "font-semibold tracking-[-0.01em] text-foreground md:truncate md:px-1.5",
            PHONE_TITLE_CLASS,
          )}
        >
          {folder.name}
        </h1>
      </div>
    </div>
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
