import { useNavigate, useParams } from "@tanstack/react-router"
import { ChevronRight, Folder } from "lucide-react"
import { type DragEvent, useState } from "react"
import { useCanEditSpace, useMoveLabel } from "@/components/space-label"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import {
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
} from "@/components/ui/sidebar"
import { useRenameFolder, useTrashFolder } from "@/features/folders/mutations"
import { useInlineRename } from "@/hooks/use-inline-rename"
import { cn } from "@/lib/utils"
import { useCreateDialog } from "../CreateDialog"
import { useMoveToSpaceDialog } from "../MoveToSpaceDialog"
import { TreeNodeItem } from "./TreeNodeItem"
import { TreeRowActions } from "./TreeRowActions"
import {
  type DropTarget,
  type Folder as FolderModel,
  hasActiveDrawing,
  type TreeNode,
  treeNodeKey,
} from "./tree"
import { useSidebarDnD } from "./use-sidebar-dnd"

type FolderItemProps = {
  folder: FolderModel
  childNodes: TreeNode[]
}

export function FolderItem({ folder, childNodes }: FolderItemProps) {
  const navigate = useNavigate()
  // Non-strict: on Home no drawing is open and there is no $id param
  const { id: currentDrawingId } = useParams({ strict: false })
  const {
    dragItem,
    dropTarget,
    onDragStart,
    onDragEnd,
    onDragOver,
    onDragLeave,
    onDrop,
  } = useSidebarDnD()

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
  const { requestMoveToSpace } = useMoveToSpaceDialog()
  const moveLabel = useMoveLabel(folder.space)
  const canEdit = useCanEditSpace()(folder.space)

  const containsActive = hasActiveDrawing(childNodes, currentDrawingId)
  const [isExpanded, setIsExpanded] = useState(containsActive)

  const handleTrash = () => {
    // Instant, no confirm — the mutation shows the undo toast itself
    trashFolder(folder)
    // Trashing the subtree holding the open drawing lands on Home,
    // never on a dead URL
    if (containsActive) navigate({ to: "/draw" })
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

  // An empty folder has nothing to reveal, so it gets no collapsible at all —
  // no trigger to pulse an empty CollapsibleContent open and shut, and no
  // aria-expanded/aria-controls promising a disclosure that doesn't exist.
  // Dropping into the folder still expands it (handleDrop) once it gains
  // children, at which point the collapsible mounts already open.
  const row = (
    <div
      className={cn(
        "group/tree-row relative flex w-full rounded-md transition-colors",
        isDragging && "opacity-50",
      )}
      {...dropTargetProps}
    >
      <SidebarMenuButton
        draggable={canEdit}
        onDragStart={onDragStart({
          type: "folder",
          id: folder.id,
          space: folder.space,
        })}
        onDragEnd={onDragEnd}
        className={cn(
          // Below md the row actions are always shown, so reserve their slot.
          "h-auto cursor-pointer gap-1.5 px-2 py-1.5 pr-2! text-[13px] active:cursor-grabbing max-md:pr-7! [&>svg]:size-auto",
          rename.isRenaming && "pr-3! max-md:pr-3!",
        )}
      >
        <Folder className="h-3.5! w-3.5! shrink-0 text-muted-foreground/60" />
        {rename.isRenaming ? (
          <Input {...rename.inputProps} className="h-5 rounded px-1 text-sm" />
        ) : (
          <span className="truncate transition-colors">{folder.name}</span>
        )}
        {/* Trailing disclosure per the prototype — shown on every folder,
            empty ones included. From md up it yields to the hover-revealed
            row actions in the same right-edge slot; below md it sits beside
            them. */}
        <ChevronRight
          className={cn(
            "ml-auto h-3! w-3! shrink-0 text-muted-foreground/60 transition-transform duration-150 ease-out",
            "md:group-focus-within/tree-row:opacity-0 md:group-hover/tree-row:opacity-0",
            isExpanded && "rotate-90",
            rename.isRenaming && "opacity-0",
          )}
        />
      </SidebarMenuButton>

      {/* Every folder action changes it, so a view-only one has no menu. */}
      {canEdit && (
        <TreeRowActions
          isRenaming={rename.isRenaming}
          onStartRename={() => rename.start(folder.name)}
          onCreateDrawing={() =>
            openCreateDrawingDialog({ id: folder.id, name: folder.name })
          }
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
      {hasChildren ? (
        <CollapsibleTrigger render={row} nativeButton={false} />
      ) : (
        row
      )}
      {hasChildren && (
        <CollapsibleContent>
          <SidebarMenuSub
            className="ml-3 mr-0 gap-0 border-sidebar-border/50 pl-2 pr-0 py-0 translate-x-0"
            {...dropTargetProps}
          >
            {childNodes.map((node) => (
              <TreeNodeItem key={treeNodeKey(node)} node={node} />
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      )}
    </SidebarMenuItem>
  )

  if (!hasChildren) return item

  return (
    <Collapsible open={isExpanded} onOpenChange={setIsExpanded} render={item} />
  )
}
