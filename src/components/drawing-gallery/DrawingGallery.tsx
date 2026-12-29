import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  Copy,
  Download,
  Folder as FolderIcon,
  MoreHorizontal,
  Pencil,
  Star,
  StarOff,
  Trash2,
  UserRound,
  Users,
} from "lucide-react"
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react"
import { ListMotion } from "@/components/list-motion"
import { LiveAvatarStack } from "@/components/live-badge"
import { RenameDialog } from "@/components/rename-dialog"
import {
  canEditIn,
  moveLabelFor,
  SpaceLabelContent,
  type SpaceLabelProps,
  spaceLabelFor,
  useSharedSpaces,
} from "@/components/space-label"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { UserAvatar } from "@/components/user-avatar"
import type { LiveDrawing } from "@/features/collab/live"
import { useLiveDrawings } from "@/features/collab/queries"
import { exportDrawing } from "@/features/drawings/export"
import {
  useDuplicateDrawing,
  useToggleStarDrawing,
} from "@/features/drawings/mutations"
import { type Drawing, drawingPreviewUrl } from "@/features/drawings/queries"
import type { Folder } from "@/features/folders/queries"
import type { MoveSource } from "@/features/spaces/mutations"
import { isSharedSpace } from "@/features/spaces/space-ids"
import { useDelayedVisible } from "@/hooks/use-delayed-visible"
import { useOpenedOnce } from "@/hooks/use-opened-once"
import { formatAgo } from "@/lib/relative-time"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { DEFAULT_SORT, type SortOrder, sortDrawings } from "./browse"
import { CardGrid, GRID_CLASS } from "./CardGrid"
import { SelectionCheckbox } from "./SelectionCheckbox"
import { useGallerySelection } from "./selection"

/** The card's resting frame (the Etched card recipe: top-lit gradient over
 * a hairline border); interactive cards layer hover/active on top. The browser
 * skips cards outside the viewport, at a card's usual height until seen. */
export const CARD_FRAME_CLASS =
  "[content-visibility:auto] [contain-intrinsic-block-size:auto_205px] relative flex flex-col overflow-hidden rounded-card border border-card-border bg-gradient-to-b from-card-from to-card-to shadow-card"

/** The interactive lift: the border sharpens and the shadow grows. */
export const CARD_HOVER_CLASS =
  "transition-[box-shadow,border-color,scale] duration-150 hover:border-card-border-hover hover:shadow-card-hover"

const DEFAULT_SKELETON_COUNT = 8

// Loaded with the first selection: it brings the bulk mutations along
const SelectionBar = lazy(() =>
  import("./SelectionBar").then((mod) => ({ default: mod.SelectionBar })),
)

/**
 * The app's one drawing grid: preview cards sorted newest-edited first, with
 * a delayed skeleton while loading and an `empty` slot for the zero state.
 * Home caps it with `limit`; browse renders it whole; trash will reuse it.
 */
export function DrawingGallery({
  drawings,
  folders,
  isPending,
  limit,
  sort = DEFAULT_SORT,
  query,
  spaceLabels = false,
  loadingLabel,
  onTrash,
  onMoveToSpace,
  selectable = false,
  empty,
}: {
  /** Any order — the server sorts, but autosave patches cache rows in place
   * without reordering, so the gallery sorts for itself. */
  drawings: Drawing[]
  /** When provided, cards carry folder attribution (Home and the All view —
   * scoped views omit it). */
  folders?: Folder[]
  isPending: boolean
  /** Cap applied after sorting (Home's 8 recents). */
  limit?: number
  /** Grid order — browse's sort dropdown; everywhere else keeps Recent. */
  sort?: SortOrder
  /** The browse search, so title matches sort ahead of scene-text matches. */
  query?: string
  /** Cards say which space they live in: search results that span both. */
  spaceLabels?: boolean
  /** Accessible name for the loading grid. */
  loadingLabel: string
  /** Card overflow action "Move to trash" (spec §5.11): tier-1 destructive,
   * identical everywhere — pages wire `useTrashDrawing`, which removes the
   * card optimistically and shows the undo toast itself. No confirm dialog. */
  onTrash: (drawing: Drawing) => void
  /** Card overflow action "Move to Team" (or another shared space) — pages
   * pass `requestMoveToSpace`, which is null without shared spaces. */
  onMoveToSpace?: ((item: MoveSource, name: string) => void) | null
  /** Cards get select boxes and the grid a bulk action bar. */
  selectable?: boolean
  /** Rendered when loading settles on zero drawings. */
  empty: React.ReactNode
}) {
  // Spec §4.3: skeletons appear only after ~150 ms — cache hits render
  // instantly, and loads that beat the grace period never flash one.
  const showSkeleton = useDelayedVisible(isPending)

  const sorted = useMemo(() => {
    const ordered = sortDrawings(drawings, sort, query)
    return limit === undefined ? ordered : ordered.slice(0, limit)
  }, [drawings, limit, sort, query])

  const order = useMemo(() => sorted.map((drawing) => drawing.id), [sorted])
  const selection = useGallerySelection(order)
  const selecting = selection.selected.size > 0
  const live = useLiveDrawings()
  const spaces = useSharedSpaces(!isPending && sorted.length > 0)

  const foldersById = useMemo(
    () => new Map((folders ?? []).map((folder) => [folder.id, folder])),
    [folders],
  )

  if (isPending) {
    return showSkeleton ? (
      <LoadingGrid
        label={loadingLabel}
        count={limit ?? DEFAULT_SKELETON_COUNT}
      />
    ) : null
  }

  if (sorted.length === 0) return <ListMotion ids={order}>{empty}</ListMotion>

  // Resolve each space once per render. Spread the values so memoized cards
  // receive only strings and booleans, even after a permission change.
  const bySpace = new Map<string, CardSpaceProps>()
  function cardSpace(space: Drawing["space"]): CardSpaceProps {
    const cached = bySpace.get(space)
    if (cached) return cached
    const props = {
      canEdit: canEditIn(spaces, space),
      moveLabel: onMoveToSpace ? moveLabelFor(spaces, space) : null,
      ...(spaceLabels && spaceLabelFor(spaces, space)),
    }
    bySpace.set(space, props)
    return props
  }

  return (
    <ListMotion ids={order}>
      <CardGrid
        ids={order}
        renderCard={(index) => {
          const drawing = sorted[index]
          return (
            <DrawingCard
              key={drawing.id}
              drawing={drawing}
              folder={
                drawing.folderId ? foldersById.get(drawing.folderId) : undefined
              }
              {...cardSpace(drawing.space)}
              live={live.get(drawing.id) ?? null}
              onTrash={onTrash}
              onMoveToSpace={onMoveToSpace}
              checked={selection.selected.has(drawing.id)}
              selecting={selecting}
              onToggle={selectable ? selection.toggle : undefined}
            />
          )
        }}
      />
      {selecting && (
        <Suspense fallback={null}>
          <SelectionBar
            selected={sorted.filter((d) => selection.selected.has(d.id))}
            total={sorted.length}
            onSelectAll={selection.selectAll}
            onClear={selection.clear}
          />
        </Suspense>
      )}
    </ListMotion>
  )
}

// Placeholder cards mirror DrawingCard's frame so the loaded grid lands on
// the same footprint instead of popping into empty space.
export function LoadingGrid({
  label,
  count,
}: {
  label: string
  count: number
}) {
  return (
    <div role="status" aria-label={label} className={GRID_CLASS}>
      {Array.from({ length: count }, (_, i) => (
        <div
          // Static list — index keys are fine
          key={i}
          className={CARD_FRAME_CLASS}
        >
          <Skeleton className="aspect-[4/3] rounded-none border-b border-hairline motion-reduce:animate-none" />
          <div className="flex flex-col gap-1.5 px-3 py-2.5">
            <Skeleton className="h-3.5 w-24 motion-reduce:animate-none" />
            <Skeleton className="h-3 w-16 motion-reduce:animate-none" />
          </div>
        </div>
      ))}
    </div>
  )
}

type CardSpaceProps = Partial<SpaceLabelProps> & {
  canEdit: boolean
  moveLabel: string | null
}

// Anchors can't nest, and the attribution chip is itself a link to the
// folder page (spec §5.3) — so the card is a div with a stretched link to
// the drawing, and the chip sits above it on its own z-layer.
//
// Memoized: a poll, a star, or one more selected card re-renders only the
// cards it changes. Every prop must keep its identity between renders.
const DrawingCard = memo(function DrawingCard({
  drawing,
  folder,
  label,
  iconKey,
  canEdit,
  moveLabel,
  live,
  onTrash,
  onMoveToSpace,
  checked,
  selecting,
  onToggle,
}: CardSpaceProps & {
  drawing: Drawing
  folder?: Folder
  live: LiveDrawing | null
  onTrash: (drawing: Drawing) => void
  onMoveToSpace?: ((item: MoveSource, name: string) => void) | null
  checked: boolean
  selecting: boolean
  /** Missing: the card can't be selected. */
  onToggle?: (id: string, extend: boolean) => void
}) {
  return (
    <div
      id={`card-${drawing.id}`}
      data-motion-id={drawing.id}
      className={cn(
        CARD_FRAME_CLASS,
        CARD_HOVER_CLASS,
        "group active:scale-[0.99]",
        checked && "border-iris ring-1 ring-iris hover:border-iris",
      )}
    >
      <Link
        to="/draw/$id"
        params={{ id: drawing.id }}
        aria-label={drawing.name}
        className="absolute inset-0 rounded-card"
        // While selecting, a click on the card selects instead of opening
        preload={onToggle && selecting ? false : undefined}
        onClick={(event) => {
          if (!onToggle || !selecting) return
          event.preventDefault()
          onToggle(drawing.id, event.shiftKey)
        }}
      />
      {/* `relative` paints this above the stretched link; pointer-events-none
          lets clicks reach it. */}
      <div className="pointer-events-none relative aspect-[4/3] overflow-hidden border-b border-hairline">
        <Preview drawing={drawing} />
        {onToggle && (
          <SelectionCheckbox
            name={drawing.name}
            checked={checked}
            selecting={selecting}
            onToggle={(extend) => onToggle(drawing.id, extend)}
          />
        )}
        <LiveAvatarStack
          live={live}
          className="absolute bottom-2 left-2 animate-in fade-in-0 zoom-in-95 duration-200"
        />
        {/* On the preview, not the footer: the footer has no room left */}
        {label !== undefined && iconKey && (
          <SpaceLabelContent
            label={label}
            iconKey={iconKey}
            className="absolute top-2 right-2 h-5 rounded-[5px] bg-keycap-from px-1.5 text-[11px] font-medium text-muted-foreground shadow-keycap"
          />
        )}
      </div>
      <div className="flex items-center gap-2 px-3 py-2.5">
        {isSharedSpace(drawing.space) && (
          <CreatorAvatar creator={drawing.creator} />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[13px] font-medium text-foreground">
            {drawing.name}
          </span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            {folder && (
              <>
                <Link
                  to="/folder/$id"
                  params={{ id: folder.id }}
                  className="relative z-10 flex min-w-0 items-center gap-1 transition-colors duration-150 hover:text-foreground"
                >
                  <FolderIcon className="h-3 w-3 shrink-0 fill-iris/70 text-iris" />
                  <span className="truncate">{folder.name}</span>
                </Link>
                <span aria-hidden className="text-muted-foreground/50">
                  ·
                </span>
              </>
            )}
            <TimeAgo at={drawing.updatedAt} />
          </span>
        </div>
        <CardActions
          drawing={drawing}
          canEdit={canEdit}
          onTrash={() => onTrash(drawing)}
          moveToSpace={
            onMoveToSpace && moveLabel
              ? {
                  label: moveLabel,
                  onSelect: () =>
                    onMoveToSpace(
                      { type: "drawing", id: drawing.id, space: drawing.space },
                      drawing.name,
                    ),
                }
              : undefined
          }
        />
      </div>
    </div>
  )
})

function subscribeHalfMinute(onChange: () => void) {
  const timer = setInterval(onChange, 30_000)
  return () => clearInterval(timer)
}

/** "5m ago", kept current by its own timer: an unchanged card never re-renders. */
function TimeAgo({ at }: { at: Date }) {
  const label = () => formatAgo(at)
  return (
    // Server and client can straddle a minute boundary
    <span suppressHydrationWarning className="shrink-0">
      {useSyncExternalStore(subscribeHalfMinute, label, label)}
    </span>
  )
}

/**
 * Who made a Team drawing, as a byline face in the footer. The Live stack
 * ("who is here now") sits on the preview instead, in cursor colors, so the
 * two never meet. A deleted creator reads "Former member".
 */
function CreatorAvatar({ creator }: { creator: Drawing["creator"] }) {
  const name = creator?.name ?? m.gallery_former_member()
  return (
    <Tooltip>
      {/* z-10 lifts it above the stretched link so hover reaches it */}
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={m.gallery_created_by({ name })}
            className="relative z-10 shrink-0 rounded-full"
          />
        }
      >
        {creator ? (
          <UserAvatar initials={creator.initials} image={creator.image} />
        ) : (
          <span
            aria-hidden
            className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-muted-foreground/40 text-muted-foreground/70"
          >
            <UserRound className="h-3.5 w-3.5" />
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  )
}

// The card's overflow menu — z-layered above the stretched drawing link,
// hidden until hover/focus when the primary pointer is a mouse. Gated on
// pointer capability, not viewport width: a touch-only tablet at desktop
// width has no hover to reveal it, so there it stays visible. Items and
// labels match the sidebar row menu.
function CardActions({
  drawing,
  canEdit,
  onTrash,
  moveToSpace,
}: {
  drawing: Drawing
  canEdit: boolean
  onTrash: () => void
  /** Hidden when the drawing has no other shared space to go to. */
  moveToSpace?: { label: string; onSelect: () => void }
}) {
  const name = drawing.name
  const starMutation = useToggleStarDrawing()
  const duplicateMutation = useDuplicateDrawing()
  const [renameOpen, setRenameOpen] = useState(false)
  const renameMounted = useOpenedOnce(renameOpen)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={m.drawings_actions_for({ name })}
              className="touch-target relative z-10 -mr-1.5 shrink-0 rounded-md p-1 text-muted-foreground/50 transition-[color,background-color,opacity] duration-150 hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground focus-visible:outline-none pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100 pointer-coarse:-mr-0.5 pointer-fine:data-popup-open:opacity-100"
            />
          }
        >
          <MoreHorizontal className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onClick={() =>
              starMutation.mutate({
                data: { id: drawing.id, starred: !drawing.starred },
              })
            }
          >
            {drawing.starred ? (
              <StarOff className="mr-2 h-4 w-4" />
            ) : (
              <Star className="mr-2 h-4 w-4" />
            )}
            {drawing.starred
              ? m.drawings_action_unstar()
              : m.drawings_action_star()}
          </DropdownMenuItem>
          {canEdit && (
            <>
              <DropdownMenuItem onClick={() => setRenameOpen(true)}>
                <Pencil className="mr-2 h-4 w-4" />
                {m.drawings_action_rename()}
              </DropdownMenuItem>
              <DropdownMenuItem
                // Gallery pages have no open canvas, so nothing to flush
                onClick={() => duplicateMutation.mutate({ id: drawing.id })}
              >
                <Copy className="mr-2 h-4 w-4" />
                {m.drawings_action_duplicate()}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onClick={() => exportDrawing(drawing)}>
            <Download className="mr-2 h-4 w-4" />
            {m.drawings_action_export()}
          </DropdownMenuItem>
          {moveToSpace && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={moveToSpace.onSelect}>
                <Users className="mr-2 h-4 w-4" />
                {moveToSpace.label}
              </DropdownMenuItem>
            </>
          )}
          {canEdit && (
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
      </DropdownMenu>
      {renameMounted && (
        <RenameDialog
          open={renameOpen}
          onOpenChange={setRenameOpen}
          target={{ kind: "drawing", id: drawing.id, name }}
        />
      )}
    </>
  )
}

/** URLs of the previews shown before. A card that scrolls back doesn't fade in. */
const shownPreviews = new Set<string>()

/** A card's preview: an SVG the server renders and the browser caches. */
export function Preview({
  drawing,
}: {
  drawing: Pick<Drawing, "id" | "name" | "updatedAt">
}) {
  const src = drawingPreviewUrl(drawing)
  const [ready, setReady] = useState(() => shownPreviews.has(src))
  // By URL, so an edited drawing starts over.
  const [failed, setFailed] = useState({ src, times: 0 })
  const failures = failed.src === src ? failed.times : 0
  const fail = () => setFailed({ src, times: failures + 1 })
  // An image doesn't tell a lost connection from a drawing with nothing to
  // show, so the first failure asks again. The query retries, also on
  // reconnect; once it has the image, the card gets a second try.
  const { data: available } = useQuery({
    // Each card's own, and gone with it: an old answer would skip the retry.
    queryKey: ["drawing-preview", src, useId()],
    gcTime: 0,
    queryFn: async () => {
      const response = await fetch(src)
      if (response.status >= 500) throw new Error("Preview failed to load")
      return response.status === 200
    },
    enabled: failures === 1,
    // Long enough for a server restart.
    retry: 5,
  })
  // A server-rendered image can settle before React listens for its events.
  const settle = useCallback((img: HTMLImageElement | null) => {
    if (!img?.complete) return
    const src = img.getAttribute("src") ?? ""
    if (img.naturalWidth > 0) {
      shownPreviews.add(src)
      setReady(true)
    } else setFailed({ src, times: 1 })
  }, [])

  return (
    // pointer-events-none: this div is positioned and DOM-later than the
    // card's stretched link, so it would otherwise paint above the link and
    // swallow clicks on the whole preview area.
    <div className="pointer-events-none relative h-full w-full">
      {failures > 1 || (failures === 1 && !available) ? (
        <div
          role="img"
          aria-label={m.gallery_no_preview()}
          className="absolute inset-0 flex items-center justify-center"
        >
          <Pencil className="h-5 w-5 text-muted-foreground/30" />
        </div>
      ) : (
        <img
          ref={settle}
          src={src}
          alt={m.gallery_preview_of({ name: drawing.name })}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => {
            shownPreviews.add(src)
            setReady(true)
          }}
          onError={fail}
          // Reduced-motion keeps the fade: opacity-only is already the gentle form.
          //
          // In dark chrome, element colors assume a light canvas (default stroke
          // is near-black), so the export is re-tinted with Excalidraw's own
          // THEME_FILTER — the same filter its dark canvas and
          // exportWithDarkMode apply.
          className={cn(
            "h-full w-full object-contain p-2 transition-opacity duration-200 ease-out",
            "dark:[filter:invert(93%)_hue-rotate(180deg)]",
            ready ? "opacity-100" : "opacity-0",
          )}
        />
      )}
    </div>
  )
}
