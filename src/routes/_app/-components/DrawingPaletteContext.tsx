import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  Copy,
  FolderInput,
  MessageSquarePlus,
  Pencil,
  Star,
  StarOff,
  Trash2,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { RenameDialog } from "@/components/rename-dialog"
import { useCanEditSpace } from "@/components/space-label"
import {
  useDuplicateDrawing,
  useMoveDrawingToFolder,
  useToggleStarDrawing,
  useTrashDrawing,
} from "@/features/drawings/mutations"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { m } from "@/paraglide/messages"
import {
  type PaletteContextRow,
  type PaletteContextSection,
  usePaletteContextSection,
} from "./CommandPalette"
import { useMoveToSpaceDialog } from "./MoveToSpaceDialog"

type DrawingPaletteContextProps = {
  drawingId: string
  /** Starts placing a comment on the canvas. */
  onAddComment: () => void
}

/**
 * Contributes the canvas's "This drawing" palette section (spec §5.4):
 * Add comment (starts placing one on the canvas), Rename (closes into the standard rename dialog), Star/Unstar (label follows
 * current state), Duplicate, Move to folder… (nested picker, optimistic move), Move to
 * trash (tier-1: instant, undo toast, lands on Home). In a space the member
 * can only view, just Add comment and Star/Unstar.
 * Reads from the live drawings list, so a trashed drawing — whose section is
 * a later slice — contributes nothing.
 */
export function DrawingPaletteContext({
  drawingId,
  onAddComment,
}: DrawingPaletteContextProps) {
  const navigate = useNavigate()
  const [renameOpen, setRenameOpen] = useState(false)

  // The list cache, not the detail query: renames and star toggles patch the
  // list optimistically, so row labels track them in the same frame
  const { data: drawing } = useQuery({
    ...drawingsQueryOptions(),
    select: (drawings) => drawings.find((d) => d.id === drawingId),
  })

  const canEditSpace = useCanEditSpace()
  const starMutation = useToggleStarDrawing()
  const starMutate = starMutation.mutate
  const duplicateMutate = useDuplicateDrawing().mutate
  const { flushCanvas } = useMoveToSpaceDialog()
  const moveMutation = useMoveDrawingToFolder()
  const moveMutate = moveMutation.mutate
  const trashDrawing = useTrashDrawing()
  // Latest-ref so the section memo doesn't rebuild every render just because
  // useTrashDrawing returns a fresh closure each time
  const trashDrawingRef = useRef(trashDrawing)
  useEffect(() => {
    trashDrawingRef.current = trashDrawing
  })

  const section = useMemo<PaletteContextSection | null>(() => {
    if (!drawing) return null
    const rows: PaletteContextRow[] = [
      {
        id: "drawing:add-comment",
        label: m.comments_add(),
        icon: MessageSquarePlus,
        onSelect: onAddComment,
      },
      {
        id: "drawing:star",
        label: drawing.starred
          ? m.palette_drawing_unstar()
          : m.palette_drawing_star(),
        icon: drawing.starred ? StarOff : Star,
        onSelect: () =>
          starMutate({
            data: { id: drawing.id, starred: !drawing.starred },
          }),
      },
    ]
    // What a view-only member can do; the rest changes the drawing.
    if (!canEditSpace(drawing.space))
      return { title: m.palette_drawing_section(), rows }
    const [addComment, star] = rows
    return {
      title: m.palette_drawing_section(),
      rows: [
        addComment,
        {
          id: "drawing:rename",
          label: m.palette_drawing_rename(),
          icon: Pencil,
          onSelect: () => setRenameOpen(true),
        },
        star,
        {
          id: "drawing:duplicate",
          label: m.palette_drawing_duplicate(),
          icon: Copy,
          // The open canvas is this drawing: save its last edits first
          onSelect: () =>
            duplicateMutate({ id: drawing.id, beforeDuplicate: flushCanvas }),
        },
        {
          id: "drawing:move-folder",
          label: m.palette_drawing_move_folder(),
          icon: FolderInput,
          // Reversible mutation, so no confirm: the move lands optimistically
          // and rolls back with an error toast on failure (spec §4.3)
          pickFolder: (folderId) => {
            // Same destination is a no-op — the server refreshes updatedAt on
            // every update, which would wrongly promote the drawing in the
            // recency-sorted launcher (same guard as the sidebar drag-drop)
            if (folderId === drawing.folderId) return
            moveMutate({ data: { id: drawing.id, updateData: { folderId } } })
          },
        },
        {
          id: "drawing:trash",
          label: m.palette_drawing_trash(),
          icon: Trash2,
          destructive: true,
          onSelect: () => {
            // Instant, no confirm — the mutation shows the undo toast itself.
            // The viewed drawing was just trashed, so land on Home, not on a
            // read-only canvas under a purge banner.
            trashDrawingRef.current(drawing)
            navigate({ to: "/draw" })
          },
        },
      ],
    }
  }, [
    drawing,
    canEditSpace,
    onAddComment,
    starMutate,
    duplicateMutate,
    flushCanvas,
    moveMutate,
    navigate,
  ])

  usePaletteContextSection(section)

  if (!drawing) return null
  return (
    <RenameDialog
      open={renameOpen}
      onOpenChange={setRenameOpen}
      target={{ kind: "drawing", id: drawing.id, name: drawing.name }}
    />
  )
}
