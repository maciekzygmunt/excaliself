import {
  Copy,
  Download,
  FilePlus,
  MoreHorizontal,
  Pencil,
  Star,
  StarOff,
  Trash2,
  Users,
} from "lucide-react"
import { useState } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SidebarMenuAction } from "@/components/ui/sidebar"
import { useOpenedOnce } from "@/hooks/use-opened-once"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

type TreeRowActionsProps = {
  /** The drawing's or folder's name, for screen readers. */
  name: string
  isRenaming: boolean
  // Rename, trash and duplicate are missing where the member can only view
  onStartRename?: () => void
  // Tier-1 destructive: fires immediately — no confirm dialog. The caller
  // shows the undo toast (trash is the safety net).
  onTrash?: () => void
  // Folder rows offer creating a drawing scoped to that folder
  onCreateDrawing?: () => void
  // Drawing rows offer starring; the label follows current state
  starred?: boolean
  onToggleStar?: () => void
  // Rows with another shared space to go to offer the move (opens its confirm)
  moveToSpace?: { label: string; onSelect: () => void }
  // Drawing rows offer a copy next to the original
  onDuplicate?: () => void
  // Drawing rows offer a download as an `.excalidraw` file
  onExport?: () => void
}

// Callers must wrap the row in `group/tree-row` on whichever element should
// scope the hover/focus reveal (the SidebarMenuItem for a drawing, the inner
// row div for a folder so children in CollapsibleContent don't count).
export function TreeRowActions({
  name,
  isRenaming,
  onStartRename,
  onTrash,
  onCreateDrawing,
  starred,
  onToggleStar,
  moveToSpace,
  onDuplicate,
  onExport,
}: TreeRowActionsProps) {
  const [open, setOpen] = useState(false)
  // A long tree has hundreds of these menus, and few ever open.
  const mounted = useOpenedOnce(open)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <SidebarMenuAction
            aria-label={m.drawings_actions_for({ name })}
            className={cn(
              "text-muted-foreground/30 md:pointer-fine:opacity-0 group-hover/tree-row:opacity-100 group-focus-within/tree-row:opacity-100 data-popup-open:opacity-100 [&>svg]:size-auto",
              // Use `invisible` (not `hidden`) so the trigger stays in
              // layout while renaming — otherwise the closing popup
              // loses its anchor and flashes at viewport (0, 0)
              isRenaming && "invisible pointer-events-none",
            )}
            // Stop pointer/click from bubbling to ancestor triggers such as
            // FolderItem's CollapsibleTrigger
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          />
        }
      >
        <MoreHorizontal className="h-3.5! w-3.5!" />
      </DropdownMenuTrigger>
      {mounted && (
        <DropdownMenuContent
          side="right"
          align="start"
          // A rename moves focus to its input instead
          finalFocus={!isRenaming}
          // Portaled, but still a React child of the row — clicks bubble
          // through the React tree to ancestor triggers such as FolderItem's
          // CollapsibleTrigger unless fenced here
          onClick={(e) => e.stopPropagation()}
        >
          {onCreateDrawing && (
            <DropdownMenuItem onClick={onCreateDrawing}>
              <FilePlus className="mr-2 h-4 w-4" />
              {m.sidebar_new_drawing()}
            </DropdownMenuItem>
          )}
          {onToggleStar &&
            (starred ? (
              <DropdownMenuItem onClick={onToggleStar}>
                <StarOff className="mr-2 h-4 w-4" />
                {m.drawings_action_unstar()}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={onToggleStar}>
                <Star className="mr-2 h-4 w-4" />
                {m.drawings_action_star()}
              </DropdownMenuItem>
            ))}
          {onStartRename && (
            <DropdownMenuItem onClick={onStartRename}>
              <Pencil className="mr-2 h-4 w-4" />
              {m.drawings_action_rename()}
            </DropdownMenuItem>
          )}
          {onDuplicate && (
            <DropdownMenuItem onClick={onDuplicate}>
              <Copy className="mr-2 h-4 w-4" />
              {m.drawings_action_duplicate()}
            </DropdownMenuItem>
          )}
          {onExport && (
            <DropdownMenuItem onClick={onExport}>
              <Download className="mr-2 h-4 w-4" />
              {m.drawings_action_export()}
            </DropdownMenuItem>
          )}
          {moveToSpace && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={moveToSpace.onSelect}>
                <Users className="mr-2 h-4 w-4" />
                {moveToSpace.label}
              </DropdownMenuItem>
            </>
          )}
          {onTrash && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={onTrash}
                className="text-destructive focus:text-destructive"
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {m.drawings_action_trash()}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )
}
