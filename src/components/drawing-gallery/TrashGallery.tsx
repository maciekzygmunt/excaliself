import { Link } from "@tanstack/react-router"
import { Folder as FolderIcon, Trash2 } from "lucide-react"
import { useMemo } from "react"
import { DangerConfirmDialog } from "@/components/danger-confirm-dialog"
import { isSharedSpace } from "@/features/spaces/space-ids"
import { describeContents } from "@/features/trash/destroy-copy"
import type { TrashedDrawing, TrashedFolder } from "@/features/trash/queries"
import { purgeCountdownLabel } from "@/features/trash/retention"
import { useDelayedVisible } from "@/hooks/use-delayed-visible"
import { formatAgo } from "@/lib/relative-time"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { CardGrid } from "./CardGrid"
import {
  CARD_FRAME_CLASS,
  CARD_HOVER_CLASS,
  LoadingGrid,
  Preview,
} from "./DrawingGallery"

const DEFAULT_SKELETON_COUNT = 8

/**
 * The gallery grid in trash mode (spec §5.11): the same card language as
 * browse, but units instead of drawings — a trashed folder is one card with
 * a contents count, never dispersed children — and the card actions are
 * Restore / Delete forever. Drawing cards open the read-only trashed view
 * at /draw/$id; folder cards don't link anywhere. Team cards also say who
 * trashed them and when.
 */
export function TrashGallery({
  drawings,
  folders,
  isPending,
  loadingLabel,
  onRestoreDrawing,
  onRestoreFolder,
  onDeleteForever,
  empty,
}: {
  drawings: TrashedDrawing[]
  folders: TrashedFolder[]
  isPending: boolean
  /** Accessible name for the loading grid. */
  loadingLabel: string
  onRestoreDrawing: (drawing: TrashedDrawing) => void
  onRestoreFolder: (folder: TrashedFolder) => void
  /**
   * Hard-deletes one trash unit by its root id. Pessimistic (spec §4.3) —
   * the card's danger dialog awaits this with an in-button pending state.
   */
  onDeleteForever: (unitId: string) => Promise<unknown>
  /** Rendered when loading settles on an empty trash. */
  empty: React.ReactNode
}) {
  // Spec §4.3: the delayed-skeleton standard, same as the browse grid.
  const showSkeleton = useDelayedVisible(isPending)

  // Most recently trashed first — the thing you just deleted is on top.
  const units = useMemo(() => {
    const merged: TrashUnit[] = [
      ...folders.map((folder) => ({
        kind: "folder" as const,
        trashedAt: timestamp(folder.deletedAt),
        folder,
      })),
      ...drawings.map((drawing) => ({
        kind: "drawing" as const,
        trashedAt: timestamp(drawing.deletedAt),
        drawing,
      })),
    ]
    return merged.sort((a, b) => b.trashedAt - a.trashedAt)
  }, [drawings, folders])

  if (isPending) {
    return showSkeleton ? (
      <LoadingGrid label={loadingLabel} count={DEFAULT_SKELETON_COUNT} />
    ) : null
  }

  if (units.length === 0) return <>{empty}</>

  return (
    <CardGrid
      ids={units.map(unitId)}
      renderCard={(index) => {
        const unit = units[index]
        return unit.kind === "folder" ? (
          <TrashedFolderCard
            key={unit.folder.id}
            folder={unit.folder}
            onRestore={() => onRestoreFolder(unit.folder)}
            onDeleteForever={() => onDeleteForever(unit.folder.id)}
          />
        ) : (
          <TrashedDrawingCard
            key={unit.drawing.id}
            drawing={unit.drawing}
            onRestore={() => onRestoreDrawing(unit.drawing)}
            onDeleteForever={() => onDeleteForever(unit.drawing.id)}
          />
        )
      }}
    />
  )
}

type TrashUnit =
  | { kind: "folder"; trashedAt: number; folder: TrashedFolder }
  | { kind: "drawing"; trashedAt: number; drawing: TrashedDrawing }

const unitId = (unit: TrashUnit) =>
  unit.kind === "folder" ? unit.folder.id : unit.drawing.id

const timestamp = (value: Date | null) =>
  value ? new Date(value).getTime() : 0

function TrashedDrawingCard({
  drawing,
  onRestore,
  onDeleteForever,
}: {
  drawing: TrashedDrawing
  onRestore: () => void
  onDeleteForever: () => Promise<unknown>
}) {
  return (
    // Same stretched-link shape as DrawingCard: the whole card opens the
    // drawing's read-only trashed view, footer actions layer above on z-10.
    <div
      id={`card-${drawing.id}`}
      data-motion-id={drawing.id}
      className={cn(CARD_FRAME_CLASS, CARD_HOVER_CLASS, "active:scale-[0.99]")}
    >
      <Link
        to="/draw/$id"
        params={{ id: drawing.id }}
        aria-label={m.trash_view({ name: drawing.name })}
        className="absolute inset-0 rounded-card"
      />
      <div className="aspect-[4/3] overflow-hidden border-b border-hairline">
        <Preview drawing={drawing} />
      </div>
      <CardFooter
        name={drawing.name}
        meta={
          // Server and client can straddle a day boundary
          <span suppressHydrationWarning>
            {drawing.deletedAt ? purgeCountdownLabel(drawing.deletedAt) : null}
          </span>
        }
        byline={isSharedSpace(drawing.space) && <TrashedBy unit={drawing} />}
        restoreLabel={m.trash_restore_named({ name: drawing.name })}
        onRestore={onRestore}
        deleteDialog={
          <DangerConfirmDialog
            trigger={<DeleteForeverTrigger label={drawing.name} />}
            title={m.trash_delete_forever_title()}
            description={m.trash_delete_forever_description({
              name: drawing.name,
            })}
            confirmLabel={m.trash_delete_forever()}
            pendingLabel={m.trash_deleting()}
            onConfirm={onDeleteForever}
          />
        }
      />
    </div>
  )
}

function TrashedFolderCard({
  folder,
  onRestore,
  onDeleteForever,
}: {
  folder: TrashedFolder
  onRestore: () => void
  onDeleteForever: () => Promise<unknown>
}) {
  const count = m.trash_item_count({ count: folder.itemCount })
  // Count-aware danger copy (spec §4.5): "…and the 8 drawings inside".
  // itemCount minus the drawings slice is the swept subfolders.
  const contents = describeContents(
    folder.drawingCount,
    folder.itemCount - folder.drawingCount,
  )
  return (
    <div
      id={`card-${folder.id}`}
      data-motion-id={folder.id}
      className={CARD_FRAME_CLASS}
    >
      <div className="flex aspect-[4/3] items-center justify-center border-b border-hairline">
        <FolderIcon
          className="h-9 w-9 fill-iris/15 text-iris/60"
          strokeWidth={1.25}
        />
      </div>
      <CardFooter
        name={folder.name}
        meta={
          <>
            {count}
            {folder.deletedAt && (
              <>
                <span aria-hidden className="text-muted-foreground/50">
                  {" · "}
                </span>
                <span suppressHydrationWarning>
                  {purgeCountdownLabel(folder.deletedAt)}
                </span>
              </>
            )}
          </>
        }
        byline={isSharedSpace(folder.space) && <TrashedBy unit={folder} />}
        restoreLabel={m.trash_restore_named({ name: folder.name })}
        onRestore={onRestore}
        deleteDialog={
          <DangerConfirmDialog
            trigger={<DeleteForeverTrigger label={folder.name} />}
            title={m.trash_delete_forever_title()}
            description={
              contents
                ? m.trash_delete_forever_folder_description({
                    name: folder.name,
                    contents,
                  })
                : m.trash_delete_forever_description({ name: folder.name })
            }
            confirmLabel={m.trash_delete_forever()}
            pendingLabel={m.trash_deleting()}
            onConfirm={onDeleteForever}
          />
        }
      />
    </div>
  )
}

/** Card-footer trigger for the per-unit Delete forever dialog. */
function DeleteForeverTrigger({
  label,
  ...props
}: { label: string } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={m.trash_delete_forever_named({ name: label })}
      className="touch-target shrink-0 rounded-md p-1.5 text-muted-foreground/40 transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus-visible:bg-destructive/10 focus-visible:text-destructive focus-visible:outline-none pointer-coarse:px-[15px]"
      {...props}
    >
      <Trash2 className="h-3.5 w-3.5" />
    </button>
  )
}

/**
 * Who trashed a Team unit and when. Every member sees the Team trash, so
 * this answers "who do I ask?". A deleted member reads "Former member".
 */
function TrashedBy({
  unit,
}: {
  unit: Pick<TrashedDrawing, "deletedByName" | "deletedAt">
}) {
  const name = unit.deletedByName ?? m.gallery_former_member()
  return (
    // The name truncates first, so "when" always stays readable
    <>
      <Trash2
        aria-hidden
        className="mr-1 h-3 w-3 shrink-0 self-center text-muted-foreground/60"
      />
      <span className="truncate">
        <span className="sr-only">{m.trash_trashed_by({ name })}</span>
        <span aria-hidden>{name}</span>
      </span>
      {unit.deletedAt && (
        <span className="shrink-0">
          <span aria-hidden className="text-muted-foreground/50">
            {" · "}
          </span>
          {/* Server and client can straddle a minute boundary */}
          <time
            dateTime={new Date(unit.deletedAt).toISOString()}
            suppressHydrationWarning
          >
            {formatAgo(unit.deletedAt)}
          </time>
        </span>
      )}
    </>
  )
}

function CardFooter({
  name,
  meta,
  byline,
  restoreLabel,
  onRestore,
  deleteDialog,
}: {
  name: string
  meta: React.ReactNode
  /** An optional second meta line, such as who trashed a Team unit. */
  byline?: React.ReactNode
  restoreLabel: string
  onRestore: () => void
  deleteDialog: React.ReactNode
}) {
  return (
    // Meta gets the full footer width on its own row — the always-visible
    // Restore / Delete actions only crowd the name line, so "Purges in N
    // days" never truncates. Negative margins keep the taller action
    // buttons from stretching the name row.
    <div className="px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
          {name}
        </span>
        {/* z-10 keeps Restore / Delete forever clickable above the drawing
            card's stretched link (no-op for folder cards, which don't link). */}
        <div className="relative z-10 -my-1 -mr-1 flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label={restoreLabel}
            onClick={onRestore}
            className="touch-target shrink-0 rounded-md px-2 py-1 text-xs font-medium text-iris transition-colors duration-150 hover:bg-iris-muted hover:text-iris-strong focus-visible:bg-iris-muted focus-visible:outline-none"
          >
            {m.trash_restore()}
          </button>
          {deleteDialog}
        </div>
      </div>
      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
        {meta}
      </span>
      {byline && (
        <span className="mt-0.5 flex min-w-0 whitespace-pre text-xs text-muted-foreground">
          {byline}
        </span>
      )}
    </div>
  )
}
