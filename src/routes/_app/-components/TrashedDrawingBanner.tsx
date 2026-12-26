import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { RotateCcw, Trash2 } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { DangerConfirmDialog } from "@/components/danger-confirm-dialog"
import { Button } from "@/components/ui/button"
import { describeContents } from "@/features/trash/destroy-copy"
import {
  useDeleteTrashUnitForever,
  useRestoreTrashedDrawing,
} from "@/features/trash/mutations"
import { trashQueryOptions } from "@/features/trash/queries"
import { daysUntilPurge } from "@/features/trash/retention"
import { m } from "@/paraglide/messages"
import {
  type PaletteContextSection,
  usePaletteContextSection,
} from "./CommandPalette"

type TrashedDrawingInfo = {
  id: string
  name: string
  deletedAt: Date | string
  trashRootId: string | null
}

function purgeSentence(deletedAt: Date | string): string {
  const days = daysUntilPurge(deletedAt)
  if (days <= 0) return m.drawing_trashed_purge_today()
  return m.drawing_trashed_purge_in({ count: days })
}

/**
 * The banner over a trashed drawing's read-only canvas (spec §5.11): states
 * the purge countdown and offers Restore / Delete forever. Restore follows
 * the standard restore rules (optimistic; the detail query invalidation
 * flips the canvas back to editable). Delete forever is confirm-gated by the
 * tier-2 count-aware danger dialog and navigates Home on success.
 */
export function TrashedDrawingBanner({
  drawing,
  trashedBy = null,
}: {
  drawing: TrashedDrawingInfo
  /** Set when a teammate trashed it while this tab was in its Room. */
  trashedBy?: string | null
}) {
  const navigate = useNavigate()
  const restoreDrawing = useRestoreTrashedDrawing()
  const deleteForever = useDeleteTrashUnitForever()

  // The palette's context section on this view (spec §5.11): Restore and
  // Delete forever, mirroring the banner buttons. Delete forever closes into
  // the banner's own danger dialog instance, so the count-aware copy and the
  // navigate-Home-on-confirm live in one place. Keyed to the id alone (the
  // drawing prop is a fresh object every parent render) with a latest-ref
  // for the mutation closure — a fresh section each render would re-register
  // in a loop.
  const [deleteForeverOpen, setDeleteForeverOpen] = useState(false)
  const restoreDrawingRef = useRef(restoreDrawing)
  useEffect(() => {
    restoreDrawingRef.current = restoreDrawing
  })
  const drawingId = drawing.id
  const section = useMemo<PaletteContextSection>(
    () => ({
      title: m.drawing_palette_title(),
      rows: [
        {
          id: "trashed-drawing:restore",
          label: m.drawing_trashed_restore(),
          icon: RotateCcw,
          onSelect: () => restoreDrawingRef.current({ id: drawingId }),
        },
        {
          id: "trashed-drawing:delete-forever",
          label: m.drawing_trashed_delete_forever(),
          icon: Trash2,
          destructive: true,
          onSelect: () => setDeleteForeverOpen(true),
        },
      ],
    }),
    [drawingId],
  )
  usePaletteContextSection(section)

  // Delete forever destroys the whole trash *unit* (spec §5.11) — for a
  // drawing swept along by a folder trashing that's the folder subtree, so
  // the danger copy must say so with counts (spec §4.5). The unit's counts
  // live on the trash page's query; only fetched when actually needed.
  const unitId = drawing.trashRootId ?? drawing.id
  const isFolderUnit = unitId !== drawing.id
  const { data: trashItems, isPending: trashPending } = useQuery({
    ...trashQueryOptions(),
    enabled: isFolderUnit,
  })
  // A direct link to a folder-swept drawing can race the counts fetch: block
  // confirmation until it settles so the dialog is count-aware (spec §4.5).
  // If the fetch errors out (isPending goes false, no data), the generic
  // everything-inside copy below still warns and confirm unblocks — the
  // counts query mustn't be able to wedge Delete forever shut.
  const countsLoading = isFolderUnit && trashPending

  let description = m.drawing_trashed_delete_description({ name: drawing.name })
  if (isFolderUnit) {
    const unitFolder = trashItems?.folders.find((f) => f.id === unitId)
    const contents = unitFolder
      ? describeContents(
          unitFolder.drawingCount,
          unitFolder.itemCount - unitFolder.drawingCount,
        )
      : null
    description =
      unitFolder && contents
        ? m.drawing_trashed_delete_folder_contents({
            folder: unitFolder.name,
            contents,
          })
        : m.drawing_trashed_delete_folder()
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-destructive/15 bg-destructive/5 px-4 pt-[calc(env(safe-area-inset-top)+0.625rem)] pb-2.5"
    >
      <span className="inline-flex items-center gap-2 text-[13px] text-foreground">
        <Trash2 aria-hidden className="h-3.5 w-3.5 text-destructive/70" />
        {trashedBy
          ? m.drawing_trashed_by({ name: trashedBy })
          : purgeSentence(drawing.deletedAt)}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          className="text-iris-strong hover:text-iris-strong"
          onClick={() => restoreDrawing(drawing)}
        >
          {m.drawing_trashed_restore()}
        </Button>
        <DangerConfirmDialog
          open={deleteForeverOpen}
          onOpenChange={setDeleteForeverOpen}
          trigger={
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:bg-destructive/5 hover:text-destructive"
            >
              {m.drawing_trashed_delete_forever()}
            </Button>
          }
          title={m.drawing_trashed_delete_title()}
          description={description}
          confirmLabel={m.drawing_trashed_delete_forever()}
          pendingLabel={m.drawing_trashed_deleting()}
          confirmDisabled={countsLoading}
          onConfirm={async () => {
            await deleteForever(unitId)
            // The drawing no longer exists — Home, not a dead canvas URL.
            navigate({ to: "/draw", replace: true })
          }}
        />
      </span>
    </div>
  )
}
