import { useQuery } from "@tanstack/react-query"
import { Link, useLocation, useParams } from "@tanstack/react-router"
import { File, Folder, PanelLeft, Plus, Search, Trash2 } from "lucide-react"
import { type MouseEvent, useEffect, useMemo, useRef } from "react"
import { Mark } from "@/components/identity"
import {
  useCanEditSpace,
  useSharedSpaces,
  useSpaceInfo,
} from "@/components/space-label"
import { KEYCAP_CLASS } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Kbd } from "@/components/ui/kbd"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  useSidebar,
} from "@/components/ui/sidebar"
import { useLiveDrawings } from "@/features/collab/queries"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { PRIVATE_SPACE, type Space } from "@/features/spaces/space-ids"
import { useIsApplePlatform } from "@/hooks/use-is-apple-platform"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useActiveSpace } from "../ActiveSpace"
import { useCommandPalette } from "../CommandPalette"
import { useCreateDialog } from "../CreateDialog"
import { GitHubStarPrompt } from "./GitHubStarPrompt"
import { SidebarNav, SidebarNavItem } from "./SidebarNav"
import { type SidebarUser, SidebarUserMenu } from "./SidebarUserMenu"
import { SpaceRail, SpaceSegments } from "./SpaceSegments"
import { StarredSection } from "./StarredSection"
import { useSpaceSwipe } from "./space-gestures"
import { TreeNodes } from "./TreeNodes"
import {
  buildTree,
  type Drawing,
  type Folder as FolderModel,
  findActiveItem,
} from "./tree"
import {
  SidebarDnDProvider,
  useSidebarDnDHandlers,
  useSidebarDnDState,
} from "./use-sidebar-dnd"

const inSpace = <T extends { space: Space }>(rows: T[], space: Space) =>
  rows.filter((row) => row.space === space)

/**
 * On phones the sidebar covers the page, so it closes when a page opens.
 * Returns the click handler for around its links.
 */
function useCloseOnNavigation() {
  const { setOpenMobile } = useSidebar()
  // Back, and moves without a link. Not the search: a space switch changes it.
  const { pathname } = useLocation()
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname marks a new page
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile])

  // Links close it at once, the one to the open page too. The router prevents
  // the default of those it follows, so a link to a new tab doesn't count.
  return (e: MouseEvent) => {
    if (e.defaultPrevented && (e.target as Element).closest("a"))
      setOpenMobile(false)
  }
}

export function DrawSidebar({ user }: { user: SidebarUser }) {
  const { data: drawings = [] } = useQuery(drawingsQueryOptions())
  const { data: folders = [] } = useQuery(foldersQueryOptions())
  const { activeSpace, sharedSpace } = useActiveSpace()
  const spaces = useSharedSpaces()
  const showRail = spaces.length > 1
  const { label } = useSpaceInfo()(activeSpace ?? PRIVATE_SPACE)
  const { openCreateDrawingDialog } = useCreateDialog()
  const { openCommandPalette } = useCommandPalette()
  const isApplePlatform = useIsApplePlatform()
  const { setOpenMobile } = useSidebar()
  const closeOnNavigation = useCloseOnNavigation()

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "n" && e.key !== "N") return
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      )
        return
      e.preventDefault()
      openCreateDrawingDialog()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [openCreateDrawingDialog])

  const foldersById = useMemo(
    () => new Map(folders.map((f) => [f.id, f])),
    [folders],
  )

  return (
    <SidebarDnDProvider foldersById={foldersById}>
      <Sidebar collapsible="offcanvas" variant="inset" className="p-0">
        <div className="flex min-h-0 flex-1" onClick={closeOnNavigation}>
          {showRail && activeSpace && (
            <SpaceRail activeSpace={activeSpace} spaces={spaces} />
          )}
          {/* A phone held sideways has no room for the list between the pinned
          parts, so there the whole column scrolls and the list keeps 4 rows. */}
          <div className="flex min-w-0 flex-1 flex-col pointer-coarse:overflow-x-hidden pointer-coarse:overflow-y-auto pointer-coarse:[scrollbar-width:none]">
            <SidebarHeader className="gap-0 px-2 pt-2 pb-0.5">
              {/* The link's and toggle's click-target padding is pulled out of
              the layout flow (-my) so the header keeps the mockup's height. */}
              <div className="flex items-center px-2 py-1.5">
                <Link
                  to="/draw"
                  search={
                    showRail && activeSpace ? { space: activeSpace } : undefined
                  }
                  title={showRail ? label : undefined}
                  className="touch-target -mx-1 -my-0.5 flex min-w-0 items-center gap-2.5 rounded-md px-1 py-0.5 focus-visible:bg-sidebar-accent focus-visible:outline-none"
                >
                  <Mark className="h-5 w-auto shrink-0 text-iris" />
                  <span className="truncate text-sm font-semibold tracking-[-0.01em] text-foreground">
                    {showRail ? label : "Excaliself"}
                  </span>
                </Link>
                <SidebarToggle />
              </div>
            </SidebarHeader>

            <div className="px-2 pt-1 pb-1.5">
              <button
                type="button"
                data-tour="new-drawing"
                onClick={() => {
                  setOpenMobile(false)
                  openCreateDrawingDialog()
                }}
                className={cn(
                  KEYCAP_CLASS,
                  "flex w-full items-center justify-center gap-1.5 py-2 text-[13px] font-medium pointer-coarse:min-h-10",
                )}
              >
                <Plus className="h-3 w-3 text-iris" strokeWidth={2.5} />
                {m.sidebar_new_drawing()}
                <Kbd>N</Kbd>
              </button>
            </div>

            {/* Styled like a search field but it's a palette trigger — no inline
            tree filter remains (spec §2.3). */}
            <div className="px-2 pb-1">
              <button
                type="button"
                data-tour="search"
                onClick={() => {
                  setOpenMobile(false)
                  openCommandPalette()
                }}
                className="flex w-full items-center gap-2 rounded-md bg-well px-2.5 py-2 text-[13px] pointer-coarse:min-h-10 text-muted-foreground shadow-well transition-colors hover:bg-well-hover focus-visible:bg-well-hover focus-visible:outline-none"
              >
                <Search
                  className="h-3.25 w-3.25 shrink-0 text-muted-foreground/50"
                  strokeWidth={2.5}
                />
                <span className="flex-1 truncate text-left">
                  {m.sidebar_search()}
                </span>
                <Kbd>{isApplePlatform ? "⌘K" : "Ctrl K"}</Kbd>
              </button>
            </div>

            {!showRail && activeSpace && sharedSpace && (
              <SpaceSegments
                activeSpace={activeSpace}
                sharedSpace={sharedSpace}
              />
            )}

            <SidebarNav />

            {activeSpace && sharedSpace ? (
              <SpaceTrack
                activeSpace={activeSpace}
                sharedSpace={sharedSpace}
                slide={!showRail}
                drawings={drawings}
                folders={folders}
              />
            ) : (
              // Solo instance: today's sidebar, one scroll region, no track.
              <SidebarContent className="gap-0 pt-0.5 [scrollbar-width:none] pointer-coarse:min-h-44">
                <SpaceBody
                  space={PRIVATE_SPACE}
                  drawings={drawings}
                  folders={folders}
                />
              </SidebarContent>
            )}

            <SidebarFooter className="gap-0 p-2">
              {user.isAdmin && (
                <GitHubStarPrompt
                  userId={user.id}
                  createdAt={user.createdAt}
                  drawingCount={drawings.length}
                />
              )}
              {/* Pinned below the scroll region — Trash stays reachable no
              matter how tall the tree grows (spec §2.3). */}
              <SidebarMenu className="gap-0">
                <SidebarNavItem
                  to="/trash"
                  label={m.sidebar_trash()}
                  icon={Trash2}
                />
              </SidebarMenu>
              <SidebarUserMenu user={user} />
            </SidebarFooter>
          </div>
        </div>
      </Sidebar>
    </SidebarDnDProvider>
  )
}

function SidebarToggle() {
  const { toggleSidebar } = useSidebar()
  return (
    <button
      type="button"
      onClick={toggleSidebar}
      aria-label={m.sidebar_toggle()}
      className="touch-target -m-1.5 ml-auto shrink-0 rounded-md p-1.5 text-muted-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-muted-foreground focus-visible:bg-sidebar-accent focus-visible:outline-none"
    >
      <PanelLeft className="h-3.5 w-3.5" />
    </button>
  )
}

/**
 * Keep both panes mounted for scrolling and drag-and-drop. Only the
 * horizontal switch slides between them. The rail switches instantly.
 */
function SpaceTrack({
  activeSpace,
  sharedSpace,
  slide,
  drawings,
  folders,
}: {
  activeSpace: Space
  sharedSpace: string
  slide: boolean
  drawings: Drawing[]
  folders: FolderModel[]
}) {
  const { setActiveSpace } = useActiveSpace()
  const onWheel = useSpaceSwipe((right) =>
    setActiveSpace(right ? sharedSpace : PRIVATE_SPACE),
  )

  return (
    <div
      className="relative min-h-0 flex-1 overflow-hidden pointer-coarse:min-h-44"
      onWheel={onWheel}
    >
      <div
        className={cn(
          "flex h-full w-[200%]",
          slide &&
            "motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-[cubic-bezier(0.2,0.8,0.2,1)]",
          activeSpace !== PRIVATE_SPACE && "-translate-x-1/2",
        )}
      >
        {[PRIVATE_SPACE, sharedSpace].map((space) => (
          <SpacePane
            key={space}
            space={space}
            shown={space === activeSpace}
            drawings={drawings}
            folders={folders}
          />
        ))}
      </div>
    </div>
  )
}

/** Each pane scrolls on its own; the hidden one is out of reach. */
function SpacePane({
  space,
  shown,
  drawings,
  folders,
}: {
  space: Space
  shown: boolean
  /** Every space's rows; the pane picks its own. */
  drawings: Drawing[]
  folders: FolderModel[]
}) {
  const ownDrawings = useMemo(() => inSpace(drawings, space), [drawings, space])
  const ownFolders = useMemo(() => inSpace(folders, space), [folders, space])
  return (
    <div
      data-sidebar="content"
      inert={!shown}
      aria-hidden={!shown}
      className="flex h-full w-1/2 min-w-0 flex-col overflow-auto pt-0.5 [scrollbar-width:none]"
    >
      <SpaceBody space={space} drawings={ownDrawings} folders={ownFolders} />
    </div>
  )
}

/**
 * Scrolls the pane to the open item's row, once per opened item, and only when
 * no row of it is in view. Returns the ref for the tree, the pane's child.
 */
function useRevealOpenRow(openId: string | undefined) {
  const treeRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const tree = treeRef.current
    const pane = tree?.parentElement
    if (!openId || !tree || !pane) return
    // Folders grow as they open, and until then the pane may have no room to
    // scroll as far as the row. So each growth tries again until it is in view.
    const observer = new ResizeObserver(() => {
      const inView = (row: Element) => {
        const { top, bottom } = row.getBoundingClientRect()
        const view = pane.getBoundingClientRect()
        return top >= view.top && bottom <= view.bottom
      }
      const rows = Array.from(
        pane.querySelectorAll('[data-sidebar="menu-button"][data-active=true]'),
      )
      // A starred drawing has two rows; the one in the tree is last.
      const row = rows.at(-1)
      if (!row || rows.some(inView)) return observer.disconnect()
      for (const animation of tree.getAnimations({ subtree: true }))
        if (
          animation instanceof CSSTransition &&
          animation.transitionProperty === "height"
        )
          animation.finish()
      // Not scrollIntoView: it would also shift the sliding track sideways.
      const { top, height } = row.getBoundingClientRect()
      const view = pane.getBoundingClientRect()
      pane.scrollTop += top + height / 2 - view.top - view.height / 2
      if (inView(row)) observer.disconnect()
    })
    observer.observe(tree)
    return () => observer.disconnect()
  }, [openId])
  return treeRef
}

// Starred and the tree share one scroll region — a fixed starred list would
// otherwise squeeze the tree out of view as stars grow.
function SpaceBody({
  space,
  drawings,
  folders,
}: {
  space: Space
  drawings: Drawing[]
  folders: FolderModel[]
}) {
  const { dropTarget } = useSidebarDnDState()
  const { onDragOver, onDragLeave, onDrop } = useSidebarDnDHandlers()
  const { openCreateDrawingDialog, openCreateFolderDialog } = useCreateDialog()
  const { setOpenMobile } = useSidebar()
  const tree = useMemo(() => buildTree(folders, drawings), [folders, drawings])
  // Non-strict: on Home nothing is open and there is no $id param. On a folder
  // page $id is the folder's.
  const { id: activeId } = useParams({ strict: false })
  const active = useMemo(
    () => findActiveItem(activeId, drawings, folders),
    [activeId, drawings, folders],
  )
  const treeRef = useRevealOpenRow(active?.id)
  const live = useLiveDrawings()
  const target = { type: "root", space } as const
  const canEdit = useCanEditSpace()(space)

  return (
    <>
      <StarredSection drawings={drawings} activeId={activeId} live={live} />

      <div
        data-motion-id="tree-header"
        className="flex items-center justify-between pt-2 pb-0.5 pr-3 pl-4 pointer-coarse:py-0"
      >
        <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-faint-foreground">
          {m.sidebar_drawings()}
        </span>
        <div className="flex items-center gap-1">
          <span className="font-mono text-[10px] tabular-nums text-faint-foreground">
            {drawings.length}
          </span>
          {canEdit && (
            <CreateMenu
              onCreateDrawing={() => {
                setOpenMobile(false)
                openCreateDrawingDialog(undefined, space)
              }}
              onCreateFolder={() => {
                setOpenMobile(false)
                openCreateFolderDialog(undefined, space)
              }}
            />
          )}
        </div>
      </div>

      <div ref={treeRef} data-motion-id="tree" className="px-2">
        <div
          className={cn(
            "min-h-50 rounded-md pb-4 transition-colors",
            dropTarget?.type === "root" &&
              dropTarget.space === space &&
              "bg-iris-muted ring-2 ring-iris-ring",
          )}
          onDragOver={onDragOver(target)}
          onDragLeave={onDragLeave}
          onDrop={onDrop(target)}
        >
          <SidebarMenu className="gap-0">
            {tree.length > 0 && (
              <TreeNodes nodes={tree} active={active} live={live} />
            )}
          </SidebarMenu>
        </div>
      </div>
    </>
  )
}

function CreateMenu({
  onCreateDrawing,
  onCreateFolder,
}: {
  onCreateDrawing: () => void
  onCreateFolder: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={m.sidebar_create_menu()}
            className="-m-1 rounded-md p-1 text-muted-foreground/40 transition-colors hover:bg-sidebar-accent hover:text-muted-foreground focus-visible:bg-sidebar-accent focus-visible:text-muted-foreground focus-visible:outline-none pointer-coarse:m-0 pointer-coarse:-mr-3 pointer-coarse:grid pointer-coarse:size-11 pointer-coarse:place-items-center"
          />
        }
      >
        <Plus className="h-3.5 w-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={onCreateDrawing}>
          <File className="mr-2 h-4 w-4" />
          {m.sidebar_new_drawing()}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onCreateFolder}>
          <Folder className="mr-2 h-4 w-4" />
          {m.sidebar_new_folder()}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
