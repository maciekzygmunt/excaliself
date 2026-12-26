import { useQuery } from "@tanstack/react-query"
import {
  Download,
  FolderInput,
  ListChecks,
  Star,
  StarOff,
  Trash2,
  Users,
  X,
} from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { SpaceChoice } from "@/components/space-choice"
import {
  moveTargets,
  sharedSpaceName,
  useCanEditSpace,
  useMoveLabel,
  useSharedSpaces,
  useSpaceInfo,
} from "@/components/space-label"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FocusFallback } from "@/components/ui/focus-fallback"
import {
  useBulkMoveToFolder,
  useBulkMoveToSpace,
  useBulkStar,
  useBulkTrash,
} from "@/features/drawings/bulk-mutations"
import { exportDrawings } from "@/features/drawings/export"
import type { Drawing } from "@/features/drawings/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { folderPaths } from "@/features/folders/subtree"
import { isSharedSpace } from "@/features/spaces/space-ids"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

/**
 * The bulk action bar over a gallery with a selection: the count, Select
 * all, and the actions. Moves and trash end the selection; Star and Export
 * keep it.
 */
export function SelectionBar({
  selected,
  total,
  onSelectAll,
  onClear,
}: {
  /** The selected drawings, in grid order. */
  selected: Drawing[]
  /** Cards on screen, for Select all. */
  total: number
  onSelectAll: () => void
  onClear: () => void
}) {
  const ids = selected.map((d) => d.id)
  const count = selected.length
  const space = selected.every((d) => d.space === selected[0]?.space)
    ? selected[0]?.space
    : undefined
  // Only one space's drawings move together, to any other shared space.
  const sharedSpaces = useSharedSpaces()
  const targets = space ? moveTargets(sharedSpaces, space) : []
  const moveLabel = useMoveLabel(space)
  const spaceInfo = useSpaceInfo()
  const canEditSpace = useCanEditSpace()
  const canEdit = selected.every((d) => canEditSpace(d.space))

  const star = useBulkStar()
  const moveToFolder = useBulkMoveToFolder()
  const moveToSpace = useBulkMoveToSpace()
  const trash = useBulkTrash()
  const [confirmMove, setConfirmMove] = useState(false)
  // The selection as the confirm opened: a refresh must not shrink the move.
  const [moving, setMoving] = useState<{
    ids: string[]
    space: Drawing["space"]
  } | null>(null)
  const movingTargets = moving ? moveTargets(sharedSpaces, moving.space) : []
  // The target; the dialog asks when there is more than one.
  const [moveTarget, setMoveTarget] = useState<string | null>(null)
  const target = movingTargets.find((shared) => shared.id === moveTarget)
  const [exporting, setExporting] = useState(false)

  const allStarred = selected.every((d) => d.starred)

  const onExport = async () => {
    setExporting(true)
    const toastId = toast.loading(m.gallery_selection_exporting({ count }))
    try {
      await exportDrawings(selected)
      toast.dismiss(toastId)
    } catch {
      toast.error(m.gallery_selection_export_failed(), { id: toastId })
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      {/* Trash takes the bar away together with the cards. */}
      <FocusFallback />
      {/* Room to scroll the last row above the bar. Phones always have it. */}
      <div aria-hidden className="h-16 shrink-0 max-md:hidden" />
      {/* Fixed, as the page scrolls the document. Centered over the panel:
          past the sidebar unless it is collapsed. */}
      <div
        data-selection-bar
        className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+1.5rem)] z-20 flex justify-center px-4 pointer-coarse:max-sm:px-2 md:pl-[calc(var(--sidebar-width)+1rem)] md:group-has-[[data-collapsible=offcanvas]]/sidebar-wrapper:pl-4"
      >
        <div
          role="region"
          aria-label={m.gallery_selection_label()}
          className="pointer-events-auto flex max-w-full items-center gap-0.5 rounded-xl border border-border bg-panel p-1 shadow-panel animate-in fade-in-0 slide-in-from-bottom-2 duration-150 pointer-coarse:max-sm:gap-0 pointer-coarse:max-sm:p-0.5 pointer-coarse:max-sm:[&>button]:w-11 pointer-coarse:max-sm:[&>button]:min-w-0 pointer-coarse:max-sm:[&>button]:shrink pointer-coarse:max-sm:[&>button]:after:w-full"
        >
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={m.gallery_selection_clear()}
            onClick={onClear}
            className="text-muted-foreground hover:text-foreground"
          >
            <X />
          </Button>
          <span
            aria-live="polite"
            className="px-1.5 text-[13px] font-medium whitespace-nowrap text-foreground tabular-nums"
          >
            <span aria-hidden className="sm:hidden">
              {count}
            </span>
            <span className="max-sm:sr-only">
              {m.gallery_selection_count({ count })}
            </span>
          </span>
          {count < total && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onSelectAll}
              className="text-muted-foreground hover:text-foreground max-sm:px-2"
            >
              {/* As in BarButton, touch gets the icon only. The span
                  keeps the button from taking its padding for icons. */}
              <span className="hidden pointer-coarse:max-xl:block">
                <ListChecks />
              </span>
              <span className="pointer-coarse:max-xl:sr-only">
                {m.gallery_selection_select_all()}
              </span>
            </Button>
          )}
          <span
            aria-hidden
            className="mx-1 h-5 w-px shrink-0 bg-border max-sm:hidden"
          />

          <BarButton
            label={
              allStarred ? m.drawings_action_unstar() : m.drawings_action_star()
            }
            onClick={() => star.mutate({ data: { ids, starred: !allStarred } })}
          >
            {allStarred ? <StarOff /> : <Star />}
          </BarButton>

          {/* A folder holds one space's drawings, so a mixed selection can't move */}
          {space && canEdit && (
            <MoveToFolderMenu
              space={space}
              selected={selected}
              onMove={(folderId) => {
                const moving = selected.filter((d) => d.folderId !== folderId)
                // Same folder is a no-op: the server would bump updatedAt
                if (moving.length > 0)
                  moveToFolder.mutate({
                    data: { ids: moving.map((d) => d.id), folderId },
                  })
                onClear()
              }}
            />
          )}

          {space && moveLabel && (
            <BarButton
              label={moveLabel}
              onClick={() => {
                setMoving({ ids, space })
                setMoveTarget(targets.length === 1 ? targets[0].id : null)
                setConfirmMove(true)
              }}
            >
              <Users />
            </BarButton>
          )}

          <BarButton
            label={m.gallery_selection_export()}
            onClick={onExport}
            disabled={exporting}
          >
            <Download />
          </BarButton>

          {canEdit && (
            <BarButton
              label={m.drawings_action_trash()}
              // The selection ends as its cards leave.
              onClick={() => trash(selected)}
              className="text-destructive hover:text-destructive"
            >
              <Trash2 />
            </BarButton>
          )}

          {moving && (
            <AlertDialog open={confirmMove} onOpenChange={setConfirmMove}>
              <AlertDialogContent>
                <MoveConfirmText
                  count={moving.ids.length}
                  // Shared → shared names the source, to say who loses access.
                  source={
                    isSharedSpace(moving.space)
                      ? spaceInfo(moving.space).label
                      : null
                  }
                  space={target ? sharedSpaceName(target) : null}
                />
                {movingTargets.length > 1 && (
                  <SpaceChoice
                    spaces={movingTargets}
                    value={moveTarget}
                    onChange={setMoveTarget}
                  />
                )}
                <AlertDialogFooter>
                  <AlertDialogCancel>{m.gallery_cancel()}</AlertDialogCancel>
                  <Button
                    variant="primary"
                    disabled={!target}
                    onClick={() => {
                      if (!target) return
                      moveToSpace.mutate({
                        data: {
                          ids: moving.ids,
                          space: target.id,
                          sourceSpace: moving.space,
                        },
                      })
                      setConfirmMove(false)
                      onClear()
                    }}
                  >
                    {target
                      ? m.move_confirm({ space: sharedSpaceName(target) })
                      : m.move_confirm_unpicked()}
                  </Button>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </div>
    </>
  )
}

// The move confirm's title and words. `space` is null until one is picked.
function MoveConfirmText({
  count,
  source,
  space,
}: {
  count: number
  source: string | null
  space: string | null
}) {
  let title: string
  let description: string
  if (source === null) {
    title = space
      ? m.gallery_selection_team_title({ count, space })
      : m.gallery_selection_pick_title({ count })
    description = space
      ? m.gallery_selection_team_description({ space })
      : m.move_pick_description()
  } else {
    title = space
      ? m.gallery_selection_between_title({ count, source, space })
      : m.gallery_selection_between_pick_title({ count, source })
    description = space
      ? m.gallery_selection_between_description({ source, space })
      : m.gallery_selection_between_pick_description({ source })
  }
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>{description}</AlertDialogDescription>
    </AlertDialogHeader>
  )
}

// Icon-only below sm, and on touch below xl, where the labels do not fit beside
// the sidebar. The label stays the accessible name either way.
function BarButton({
  label,
  className,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn("text-[13px] max-sm:px-2", className)}
      {...props}
    >
      {children}
      <span className="sr-only sm:not-sr-only pointer-coarse:max-xl:sr-only">
        {label}
      </span>
    </Button>
  )
}

/** Folder picker for the selection's space, by path; "No folder" first. */
function MoveToFolderMenu({
  space,
  selected,
  onMove,
}: {
  space: Drawing["space"]
  selected: Drawing[]
  onMove: (folderId: string | null) => void
}) {
  const { data: folders = [] } = useQuery(foldersQueryOptions())
  const options = useMemo(() => {
    const inSpace = folders.filter((folder) => folder.space === space)
    const paths = folderPaths(inSpace)
    return inSpace
      .map((folder) => ({ id: folder.id, path: paths.get(folder.id) ?? "" }))
      .sort((a, b) => a.path.localeCompare(b.path))
  }, [folders, space])
  // The folder every selected drawing is already in, if they share one
  const current = selected.every((d) => d.folderId === selected[0]?.folderId)
    ? (selected[0]?.folderId ?? null)
    : undefined

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="text-[13px] max-sm:px-2"
          />
        }
      >
        <FolderInput />
        <span className="sr-only sm:not-sr-only pointer-coarse:max-xl:sr-only">
          {m.gallery_selection_move_to_folder()}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="center"
        className="max-h-72 max-w-xs overflow-y-auto"
      >
        <DropdownMenuItem
          disabled={current === null}
          onClick={() => onMove(null)}
        >
          {m.gallery_selection_no_folder()}
        </DropdownMenuItem>
        {options.length > 0 && <DropdownMenuSeparator />}
        {options.map((option) => (
          <DropdownMenuItem
            key={option.id}
            disabled={current === option.id}
            onClick={() => onMove(option.id)}
          >
            <span className="truncate">{option.path}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
