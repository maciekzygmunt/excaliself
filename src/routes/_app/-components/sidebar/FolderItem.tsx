import { Link, useNavigate } from "@tanstack/react-router"
import { ChevronRight, Folder } from "lucide-react"
import { type DragEvent, memo, useState } from "react"
import { useCanEditSpace, useMoveLabel } from "@/components/space-label"
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import {
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  useSidebar,
} from "@/components/ui/sidebar"
import type { LiveDrawing } from "@/features/collab/live"
import { useRenameFolder, useTrashFolder } from "@/features/folders/mutations"
import { useInlineRename } from "@/hooks/use-inline-rename"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useCreateDialog } from "../CreateDialog"
import { useMoveToSpaceDialog } from "../MoveToSpaceDialog"
import { TreeNodes } from "./TreeNodes"
import { TreeRowActions } from "./TreeRowActions"
import type {
  ActiveItem,
  DropTarget,
  Folder as FolderModel,
  TreeNode,
} from "./tree"
import { useSidebarDnDHandlers, useSidebarDnDState } from "./use-sidebar-dnd"

type FolderItemProps = {
  folder: FolderModel
  childNodes: TreeNode[]
  /** The open drawing or folder page when it is this or in here, else null. */
  active: ActiveItem | null
  live: ReadonlyMap<string, LiveDrawing>
}

export const FolderItem = memo(function FolderItem({
  folder,
  childNodes,
  active,
  live,
}: FolderItemProps) {
  const navigate = useNavigate()
  const { dragItem, dropTarget } = useSidebarDnDState()
  const { onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop } =
    useSidebarDnDHandlers()

  const isDragging = dragItem?.id === folder.id

  const renameMutation = useRenameFolder()
  const rename = useInlineRename({
    onSubmit: (newName) => {
      const trimmed = newName.trim()
      if (!trimmed || trimmed === folder.name) return
      renameMutation.mutate({ data: { id: folder.id, name: trimmed } })
    },
  })

  const trashFolder = useTrashFolder()
  const { openCreateDrawingDialog } = useCreateDialog()
  const { setOpenMobile } = useSidebar()
  const { requestMoveToSpace } = useMoveToSpaceDialog()
  const moveLabel = useMoveLabel(folder.space)
  const canEdit = useCanEditSpace()(folder.space)

  const [isExpanded, setIsExpanded] = useState(active !== null)
  const isOpenPage = active?.id === folder.id
  // Opening a drawing or folder page in here shows where it is. Once per open,
  // so a folder collapsed after that stays collapsed. Set while rendering, so
  // the row is there when the sidebar scrolls to it.
  const openId = active?.id ?? null
  const [shownId, setShownId] = useState(openId)
  if (openId !== shownId) {
    setShownId(openId)
    if (openId) setIsExpanded(true)
  }

  const handleTrash = () => {
    // Instant, no confirm — the mutation shows the undo toast itself
    trashFolder(folder)
    // Trashing the subtree holding the open drawing lands on Home,
    // never on a dead URL. A folder page handles its own folder going away.
    if (active?.type === "drawing") navigate({ to: "/draw" })
  }

  const hasChildren = childNodes.length > 0
  const showDropHighlight =
    dropTarget?.type === "folder" && dropTarget.id === folder.id

  const handleDrop = (target: DropTarget) => (e: DragEvent) => {
    onDrop(target)(e)
    setIsExpanded(true)
  }

  const target: DropTarget = {
    type: "folder",
    id: folder.id,
    space: folder.space,
  }
  const dropTargetProps = {
    onDragOver: onDragOver(target),
    onDragLeave,
    onDrop: handleDrop(target),
  }

  // The name opens the folder's page. The folder icon turns into a chevron on
  // hover, which only expands. An empty folder has nothing to reveal, so it
  // gets no chevron and no collapsible.
  const row = (
    <div
      className={cn(
        "group/tree-row relative flex w-full rounded-md transition-colors",
        isDragging && "opacity-50",
      )}
      {...dropTargetProps}
    >
      <SidebarMenuButton
        render={
          rename.isRenaming ? undefined : (
            <Link to="/folder/$id" params={{ id: folder.id }} />
          )
        }
        isActive={isOpenPage}
        draggable={canEdit}
        onDragStart={onDragStart({
          type: "folder",
          id: folder.id,
          space: folder.space,
        })}
        onDragEnd={onDragEnd}
        className={cn(
          // Always reserve the row action's slot, as drawing rows do.
          "h-auto cursor-pointer gap-1.5 px-2 py-1.5 pr-7! text-[13px] pointer-coarse:pr-9! active:cursor-grabbing [&>svg]:size-auto",
          "data-[active=true]:bg-iris-muted data-[active=true]:font-medium data-[active=true]:text-iris-strong data-[active=true]:shadow-row-active",
          rename.isRenaming && "pr-3! pointer-coarse:pr-3!",
        )}
      >
        <Folder
          className={cn(
            "h-3.5! w-3.5! shrink-0",
            isOpenPage ? "text-iris" : "text-muted-foreground/60",
            // Below md and on touch there is no hover, so the chevron is
            // always there.
            hasChildren &&
              !rename.isRenaming &&
              "invisible md:pointer-fine:visible md:group-has-focus-visible/tree-row:invisible md:group-hover/tree-row:invisible",
          )}
        />
        {rename.isRenaming ? (
          <Input
            {...rename.inputProps}
            className="h-5 rounded px-1 text-sm pointer-coarse:-my-1.5 pointer-coarse:min-h-9.5"
          />
        ) : (
          <span className="truncate transition-colors">{folder.name}</span>
        )}
      </SidebarMenuButton>

      {hasChildren && !rename.isRenaming && (
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-label={
            isExpanded
              ? m.sidebar_folder_collapse({ name: folder.name })
              : m.sidebar_folder_expand({ name: folder.name })
          }
          onClick={() => setIsExpanded(!isExpanded)}
          className="absolute inset-y-0 left-0.5 flex w-6.5 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:-left-2 pointer-coarse:w-11 md:pointer-fine:opacity-0 md:group-has-focus-visible/tree-row:opacity-100 md:group-hover/tree-row:opacity-100"
        >
          <ChevronRight
            className={cn(
              "size-3.5 transition-transform duration-150 ease-out motion-reduce:transition-none",
              isExpanded && "rotate-90",
            )}
          />
        </button>
      )}

      {/* Every folder action changes it, so a view-only one has no menu. */}
      {canEdit && (
        <TreeRowActions
          isRenaming={rename.isRenaming}
          onStartRename={() => rename.start(folder.name)}
          onCreateDrawing={() => {
            setOpenMobile(false)
            openCreateDrawingDialog({ id: folder.id, name: folder.name })
          }}
          menuFinalFocus={rename.menuFinalFocus}
          onTrash={handleTrash}
          moveToSpace={
            requestMoveToSpace && moveLabel
              ? {
                  label: moveLabel,
                  onSelect: () =>
                    requestMoveToSpace(
                      { type: "folder", id: folder.id, space: folder.space },
                      folder.name,
                    ),
                }
              : undefined
          }
        />
      )}
    </div>
  )

  const item = (
    <SidebarMenuItem
      className={cn(
        "rounded-md transition-colors",
        showDropHighlight && "bg-iris-muted ring-1 ring-iris-ring",
      )}
    >
      {row}
      {hasChildren && (
        // Closed or not, the folders around the open item stay mounted, so
        // they remember which of them were collapsed by hand.
        <CollapsibleContent
          keepMounted={active !== null}
          // Room for the row menus, which reach 8px past the rows on touch.
          className="pointer-coarse:-mr-2 pointer-coarse:pr-2"
        >
          <SidebarMenuSub
            className="ml-3 mr-0 gap-0 border-sidebar-border/50 pl-2 pr-0 py-0 translate-x-0"
            {...dropTargetProps}
          >
            <TreeNodes nodes={childNodes} active={active} live={live} />
          </SidebarMenuSub>
        </CollapsibleContent>
      )}
    </SidebarMenuItem>
  )

  if (!hasChildren) return item

  return <Collapsible open={isExpanded} render={item} />
})
