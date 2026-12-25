import { Link, useNavigate } from "@tanstack/react-router"
import { File } from "lucide-react"
import { memo, useState } from "react"
import { LiveCountChip } from "@/components/live-badge"
import { useCanEditSpace, useMoveLabel } from "@/components/space-label"
import { Input } from "@/components/ui/input"
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"
import type { LiveDrawing } from "@/features/collab/live"
import { exportDrawing } from "@/features/drawings/export"
import {
  useDuplicateDrawing,
  useRenameDrawing,
  useToggleStarDrawing,
  useTrashDrawing,
} from "@/features/drawings/mutations"
import { useInlineRename } from "@/hooks/use-inline-rename"
import { cn } from "@/lib/utils"
import { useMoveToSpaceDialog } from "../MoveToSpaceDialog"
import { TreeRowActions } from "./TreeRowActions"
import type { Drawing } from "./tree"
import { useSidebarDnDHandlers } from "./use-sidebar-dnd"

type DrawingItemProps = {
  drawing: Drawing
  /** Whether it's the open drawing. */
  isActive: boolean
  live: LiveDrawing | null
}

export const DrawingItem = memo(function DrawingItem({
  drawing,
  isActive,
  live,
}: DrawingItemProps) {
  const navigate = useNavigate()
  const { onDragStart, onDragEnd } = useSidebarDnDHandlers()
  // Its own, not the drag state's: that one re-renders every row.
  const [isDragging, setIsDragging] = useState(false)

  const renameMutation = useRenameDrawing()
  const rename = useInlineRename({
    onSubmit: (newName) => {
      const trimmed = newName.trim()
      if (!trimmed || trimmed === drawing.name) return
      renameMutation.mutate({
        data: { id: drawing.id, updateData: { name: trimmed } },
      })
    },
  })

  const trashDrawing = useTrashDrawing()
  const starMutation = useToggleStarDrawing()
  const duplicateMutation = useDuplicateDrawing()
  const { requestMoveToSpace, flushCanvas } = useMoveToSpaceDialog()
  const moveLabel = useMoveLabel(drawing.space)
  const canEdit = useCanEditSpace()(drawing.space)

  const handleTrash = () => {
    // Instant, no confirm — the mutation shows the undo toast itself
    trashDrawing(drawing)
    // Trashing the open drawing lands on Home, never on a dead URL
    if (isActive) navigate({ to: "/draw" })
  }

  const content = (
    <>
      <File
        className={cn(
          "h-3.25! w-3.25! shrink-0 transition-colors",
          isActive ? "text-iris" : "text-muted-foreground/60",
        )}
      />
      {rename.isRenaming ? (
        <Input
          {...rename.inputProps}
          className="h-5 rounded px-1 text-sm pointer-coarse:-my-1.5 pointer-coarse:min-h-9.5"
        />
      ) : (
        <>
          <span className="truncate transition-colors">{drawing.name}</span>
          <LiveCountChip
            live={live}
            className="ml-auto animate-in fade-in-0 duration-200"
          />
        </>
      )}
    </>
  )

  return (
    <SidebarMenuItem
      className={cn("group/tree-row", isDragging && "opacity-50")}
      draggable={canEdit}
      onDragStart={(e) => {
        setIsDragging(true)
        onDragStart({
          type: "drawing",
          id: drawing.id,
          space: drawing.space,
        })(e)
      }}
      onDragEnd={() => {
        setIsDragging(false)
        onDragEnd()
      }}
    >
      <SidebarMenuButton
        render={
          rename.isRenaming ? undefined : (
            <Link
              to="/draw/$id"
              params={{ id: drawing.id }}
              draggable={false}
            />
          )
        }
        isActive={isActive}
        className={cn(
          // Always reserve the row action's slot so long names and the live
          // chip never run under it when it's revealed.
          "h-auto cursor-pointer gap-1.5 px-2 py-1.5 pr-7! text-[13px] pointer-coarse:pr-9! active:cursor-grabbing [&>svg]:size-auto",
          "data-[active=true]:bg-iris-muted data-[active=true]:font-medium data-[active=true]:text-iris-strong data-[active=true]:shadow-row-active",
          rename.isRenaming && "pr-3! pointer-coarse:pr-3!",
        )}
      >
        {content}
      </SidebarMenuButton>

      <TreeRowActions
        isRenaming={rename.isRenaming}
        starred={drawing.starred}
        onToggleStar={() =>
          starMutation.mutate({
            data: { id: drawing.id, starred: !drawing.starred },
          })
        }
        onStartRename={canEdit ? () => rename.start(drawing.name) : undefined}
        menuFinalFocus={rename.menuFinalFocus}
        onTrash={canEdit ? handleTrash : undefined}
        onDuplicate={
          canEdit
            ? () =>
                duplicateMutation.mutate({
                  id: drawing.id,
                  // Only the open drawing has unsaved edits to carry over
                  beforeDuplicate: isActive ? flushCanvas : undefined,
                })
            : undefined
        }
        onExport={() => exportDrawing(drawing)}
        moveToSpace={
          requestMoveToSpace && moveLabel
            ? {
                label: moveLabel,
                onSelect: () =>
                  requestMoveToSpace(
                    { type: "drawing", id: drawing.id, space: drawing.space },
                    drawing.name,
                  ),
              }
            : undefined
        }
      />
    </SidebarMenuItem>
  )
})
