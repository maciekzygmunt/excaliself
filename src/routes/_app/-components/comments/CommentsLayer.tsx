// Comment pins over the canvas, the open thread, a new thread's draft, and
// the comments panel. Pins are DOM, never scene elements, so they stay out of
// exports, the Room, and undo.

import { CaptureUpdateAction, getFormFactor } from "@excalidraw/excalidraw"
import type {
  AppState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types"
import { useQuery } from "@tanstack/react-query"
import {
  CheckIcon,
  MessageSquarePlusIcon,
  UnlinkIcon,
  XIcon,
} from "lucide-react"
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import {
  anchorAt,
  type NewAnchor,
  pinPosition,
} from "@/features/comments/anchor"
import { useMarkRead, useStartThread } from "@/features/comments/mutations"
import {
  type CommentThread,
  commentThreadsQueryOptions,
} from "@/features/comments/queries"
import { formatAgo } from "@/lib/relative-time"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { CommentComposer } from "./CommentComposer"
import {
  authorName,
  CommentThreadCard,
  PersonAvatar,
} from "./CommentThreadCard"

/** The Excalidraw tool for comment mode. Set it to start placing a comment. */
export const COMMENT_TOOL = { type: "custom", customType: "comment" } as const
/** A small pin. Its tip, at 3 21, is the hotspot: the new pin lands there. */
const COMMENT_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M3 21V12a9 9 0 1 1 9 9Z" fill="#fff" stroke="#1b1b1f" stroke-width="1.5" stroke-linejoin="round"/></svg>',
)}") 3 21, crosshair`
/** Screen pixels around a shape that still count as a click on it. */
const HIT_TOLERANCE_PX = 6
const CARD_WIDTH = 320
/** The pin's `size-8`, which stands on its anchor, and a gap to the card. */
const PIN_ROOM = 40
/** The panel's `w-80`. */
const PANEL_WIDTH = 320
const SHOW_RESOLVED_KEY = "excaliself:comments:show-resolved"

const isPlacing = ({ activeTool }: Pick<AppState, "activeTool">) =>
  activeTool.type === "custom" &&
  activeTool.customType === COMMENT_TOOL.customType

/** Excalidraw's phone layout. The panel covers most of the canvas there. */
const isPhone = ({ width, height }: Pick<AppState, "width" | "height">) =>
  getFormFactor(width, height) === "phone"

/** Whether the canvas is in comment mode. */
function usePlacing(api: ExcalidrawImperativeAPI | null) {
  const [placing, setPlacing] = useState(false)
  useEffect(() => {
    if (!api) return
    setPlacing(isPlacing(api.getAppState()))
    return api.onChange((_, state) => setPlacing(isPlacing(state)))
  }, [api])
  return placing
}

/**
 * Runs `place` before each paint of the host, and once per frame while the
 * canvas moves or its scene changes. It writes to the DOM, so a pan or a zoom
 * renders nothing.
 */
function usePlacedOnCanvas(
  api: ExcalidrawImperativeAPI | null,
  /** False when there is nothing to place. */
  enabled: boolean,
  place: () => void,
) {
  const placeRef = useRef(place)
  placeRef.current = place
  useLayoutEffect(() => placeRef.current())
  useEffect(() => {
    if (!api || !enabled) return
    let frame = 0
    const schedule = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        placeRef.current()
      })
    }
    const unsubscribe = [api.onChange(schedule), api.onScrollChange(schedule)]
    return () => {
      cancelAnimationFrame(frame)
      for (const off of unsubscribe) off()
    }
  }, [api, enabled])
}

type ScreenPoint = { left: number; top: number }

/** Puts a node on its anchor, or hides it when that is off the canvas. */
function placePin(
  node: HTMLElement,
  { left, top }: ScreenPoint,
  { width, height }: AppState,
) {
  const visible =
    left > -40 && top > -40 && left < width + 40 && top < height + 40
  node.style.visibility = visible ? "" : "hidden"
  if (visible) node.style.transform = `translate3d(${left}px, ${top}px, 0)`
}

/**
 * Puts a card beside its pin, inside the canvas and clear of the panel. In
 * the lower half it grows up from the pin, so it never gets squeezed. A phone
 * has no room beside the pin, so there it goes below or above.
 */
function placeCard(
  { style }: HTMLElement,
  pin: ScreenPoint,
  view: AppState,
  panelOpen: boolean,
  /** The height the phone bar covers. */
  coveredTop: number,
) {
  const right = view.width - 8 - (panelOpen ? PANEL_WIDTH + 12 : 0)
  const width = Math.min(CARD_WIDTH, view.width - 16)
  const toRight = pin.left + PIN_ROOM + width <= right
  const left = toRight
    ? pin.left + PIN_ROOM
    : Math.max(8, pin.left - 24 - width)
  const beside = toRight || left + width <= pin.left
  const growsUp = pin.top > view.height / 2
  const inset = Math.round(
    growsUp
      ? Math.max(8, view.height - pin.top + (beside ? -8 : PIN_ROOM))
      : Math.max(coveredTop + 8, pin.top + (beside ? -24 : 8)),
  )
  style.top = growsUp ? "auto" : "0"
  style.bottom = growsUp ? "0" : "auto"
  style.width = `${width}px`
  style.maxHeight = `${view.height - inset - 8 - (growsUp ? coveredTop : 0)}px`
  style.transform = `translate3d(${Math.round(left)}px, ${growsUp ? -inset : inset}px, 0)`
}

function readShowResolved(): boolean {
  try {
    return localStorage.getItem(SHOW_RESOLVED_KEY) === "true"
  } catch {
    return false
  }
}

function useShowResolved() {
  const [showResolved, setShowResolved] = useState(readShowResolved)
  const update = useCallback((next: boolean) => {
    setShowResolved(next)
    try {
      localStorage.setItem(SHOW_RESOLVED_KEY, String(next))
    } catch {
      // A private window keeps it for this tab only.
    }
  }, [])
  return [showResolved, update] as const
}

/** Open threads by latest activity, then resolved ones. */
function sortForList(threads: CommentThread[]) {
  return [...threads].sort((a, b) => {
    if ((a.resolvedAt === null) !== (b.resolvedAt === null))
      return a.resolvedAt === null ? -1 : 1
    return (
      new Date(b.lastActivityAt).getTime() -
      new Date(a.lastActivityAt).getTime()
    )
  })
}

type Props = {
  drawingId: string
  excalidrawAPI: ExcalidrawImperativeAPI | null
  readOnly: boolean
  panelOpen: boolean
  onPanelOpenChange: (open: boolean) => void
}

const NO_THREADS: CommentThread[] = []

export const CommentsLayer = memo(function CommentsLayer({
  drawingId,
  excalidrawAPI,
  readOnly,
  panelOpen,
  onPanelOpenChange,
}: Props) {
  const { data: threads = NO_THREADS } = useQuery(
    commentThreadsQueryOptions(drawingId),
  )
  const placing = usePlacing(excalidrawAPI)
  const [showResolved, setShowResolved] = useShowResolved()
  const [openThreadId, setOpenThreadId] = useState<string | null>(null)
  const [draft, setDraft] = useState<NewAnchor | null>(null)
  const start = useStartThread(drawingId)
  const markRead = useMarkRead(drawingId)

  const openThread = threads.find((thread) => thread.id === openThreadId)

  // Comment mode closes what is open, whatever started it: the panel's
  // button, the C key, or the ⌘K palette. On a phone that includes the panel,
  // which would cover the spot to tap.
  useEffect(() => {
    if (!placing || !excalidrawAPI) return
    setOpenThreadId(null)
    setDraft(null)
    if (isPhone(excalidrawAPI.getAppState())) onPanelOpenChange(false)
  }, [placing, excalidrawAPI, onPanelOpenChange])

  // C starts comment mode, like Excalidraw's own tool keys. Only while focus
  // is on the canvas or nowhere: in text fields, menus, dialogs, and pickers
  // (Excalidraw's color picker uses C to pick a color) the key is theirs.
  useEffect(() => {
    if (readOnly || !excalidrawAPI) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "c" && event.key !== "C") return
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
        return
      const target = event.target as HTMLElement
      if (
        target !== document.body &&
        !target.classList.contains("excalidraw-container")
      )
        return
      excalidrawAPI.setActiveTool(COMMENT_TOOL)
    }
    // Capture phase: Excalidraw's container stops keydown propagation.
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [readOnly, excalidrawAPI])

  // A click in comment mode drops the draft there; any other click on the
  // canvas closes what is open.
  useEffect(() => {
    if (!excalidrawAPI) return
    return excalidrawAPI.onPointerDown((tool, pointerDownState, event) => {
      if (
        tool.type !== "custom" ||
        tool.customType !== COMMENT_TOOL.customType
      ) {
        setOpenThreadId(null)
        setDraft(null)
        return
      }
      // Else this press's mousedown moves focus from the draft's box to the
      // canvas.
      event.preventDefault()
      const { zoom } = excalidrawAPI.getAppState()
      setDraft(
        anchorAt(
          pointerDownState.origin,
          excalidrawAPI.getSceneElements(),
          HIT_TOLERANCE_PX / zoom.value,
        ),
      )
      setOpenThreadId(null)
      // After the release, so this press doesn't start a selection box.
      window.addEventListener(
        "pointerup",
        () => excalidrawAPI.setActiveTool({ type: "selection" }),
        { once: true },
      )
    })
  }, [excalidrawAPI])

  // Escape leaves comment mode and closes what is open. Excalidraw handles
  // Escape only while it has focus, so leave comment mode here too.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      setOpenThreadId(null)
      setDraft(null)
      if (placing) excalidrawAPI?.setActiveTool({ type: "selection" })
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [placing, excalidrawAPI])

  // Opening a thread reads it, and so does a new comment while it is open.
  const openUnread = openThread?.unread === true
  const markThreadRead = markRead.mutate
  useEffect(() => {
    if (openThreadId && openUnread) markThreadRead(openThreadId)
  }, [openThreadId, openUnread, markThreadRead])

  // The thread was deleted (here or elsewhere).
  useEffect(() => {
    if (openThreadId && !openThread && !start.isPending) setOpenThreadId(null)
  }, [openThreadId, openThread, start.isPending])

  const pins = useRef(new Map<string, HTMLElement>())
  const draftPin = useRef<HTMLDivElement>(null)
  /** The open thread's card, or the draft's. */
  const card = useRef<HTMLDivElement>(null)
  // Threads whose shape is gone.
  const [detachedIds, setDetachedIds] = useState<readonly string[]>([])
  usePlacedOnCanvas(excalidrawAPI, threads.length > 0 || draft !== null, () => {
    if (!excalidrawAPI) return
    const view = excalidrawAPI.getAppState()
    const elements = excalidrawAPI.getSceneElementsMapIncludingDeleted()
    const toScreen = (point: { x: number; y: number }) => ({
      left: (point.x + view.scrollX) * view.zoom.value,
      top: (point.y + view.scrollY) * view.zoom.value,
    })
    const coveredTop =
      (card.current &&
        isPhone(view) &&
        excalidrawAPI.getViewportOffsets({ padding: 0 }).top) ||
      0
    const detached: string[] = []
    for (const thread of threads) {
      const position = pinPosition(thread, elements)
      if (position.detached) detached.push(thread.id)
      const pin = toScreen(position)
      const node = pins.current.get(thread.id)
      if (node) placePin(node, pin, view)
      if (thread.id === openThreadId && card.current)
        placeCard(card.current, pin, view, panelOpen, coveredTop)
    }
    if (draft) {
      const pin = toScreen(draft)
      if (draftPin.current) placePin(draftPin.current, pin, view)
      if (card.current)
        placeCard(card.current, pin, view, panelOpen, coveredTop)
    }
    setDetachedIds((current) =>
      current.length === detached.length &&
      current.every((id, i) => id === detached[i])
        ? current
        : detached,
    )
  })

  const listed = useMemo(
    () =>
      sortForList(
        threads.filter((thread) => thread.resolvedAt === null || showResolved),
      ),
    [threads, showResolved],
  )

  if (!excalidrawAPI) return null

  const focusThread = (thread: CommentThread) => {
    const point = pinPosition(
      thread,
      excalidrawAPI.getSceneElementsMapIncludingDeleted(),
    )
    const view = excalidrawAPI.getAppState()
    const { width, height, zoom } = view
    excalidrawAPI.updateScene({
      appState: {
        scrollX: width / 2 / zoom.value - point.x,
        scrollY: height / 2 / zoom.value - point.y,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    })
    setDraft(null)
    setOpenThreadId(thread.id)
    if (isPhone(view)) onPanelOpenChange(false)
  }

  const shown = threads.filter(
    (thread) =>
      thread.resolvedAt === null || showResolved || thread.id === openThreadId,
  )

  return (
    <>
      {/* z-[3]: above the canvas, below Excalidraw's menus (z 4). */}
      <div className="pointer-events-none absolute inset-0 z-[3] overflow-hidden">
        {shown.map((thread) => (
          // The wrapper holds the position, clear of the pin's own scale.
          <div
            key={thread.id}
            ref={(node) => {
              if (node) pins.current.set(thread.id, node)
              return () => {
                pins.current.delete(thread.id)
              }
            }}
            className="absolute top-0 left-0"
          >
            <ThreadPin
              thread={thread}
              detached={detachedIds.includes(thread.id)}
              active={thread.id === openThreadId}
              onClick={() => {
                setDraft(null)
                setOpenThreadId(thread.id === openThreadId ? null : thread.id)
              }}
            />
          </div>
        ))}
        {draft && (
          <div ref={draftPin} aria-hidden className="absolute top-0 left-0">
            <span className="absolute size-7 -translate-y-full rounded-full rounded-bl-none border-2 border-white bg-iris shadow-md" />
          </div>
        )}
      </div>

      {placing && (
        <>
          {/* Not the API's setCursor: the next move clears it. Excalidraw's
              inline hand cursor still wins while panning. */}
          <style>
            {`.excalidraw canvas.interactive { cursor: ${COMMENT_CURSOR} }`}
          </style>
          <div className="pointer-events-none absolute inset-x-0 top-[var(--canvas-top,4rem)] z-10 flex justify-center">
            <p className="rounded-full bg-popover px-3 py-1.5 text-xs shadow-md ring-1 ring-border">
              <span className="pointer-coarse:hidden">
                {m.comments_placing_hint()}
              </span>
              <span className="hidden pointer-coarse:inline">
                {m.comments_placing_hint_touch()}
              </span>
            </p>
          </div>
        </>
      )}

      {(draft || openThread) && (
        <div
          // One box for both, so sending a draft swaps its content without
          // fading in again. Opacity only: placeCard owns the transform.
          ref={card}
          // Above the panel: a narrow canvas has no room beside it.
          className={cn(
            "absolute top-0 left-0 z-20 rounded-lg bg-popover shadow-lg ring-1 ring-border transition-opacity duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] starting:opacity-0",
            draft
              ? "p-3"
              : "flex overflow-hidden pointer-coarse:overflow-y-auto",
          )}
        >
          {draft ? (
            <CommentComposer
              placeholder={m.comments_add_placeholder()}
              submitLabel={m.comments_submit()}
              autoFocus
              pending={start.isPending}
              onCancel={() => {
                setDraft(null)
                // Excalidraw's letter keys need focus on the canvas.
                document
                  .querySelector<HTMLElement>(".excalidraw-container")
                  ?.focus()
              }}
              onSubmit={(body) =>
                start.mutate(
                  { drawingId, anchor: draft, body },
                  {
                    onSuccess: (id) => {
                      setDraft(null)
                      setOpenThreadId(id)
                    },
                  },
                )
              }
            />
          ) : (
            openThread && (
              <div className="min-w-0 flex-1">
                <CommentThreadCard
                  // A new thread gets an empty reply box, not the last one's draft.
                  key={openThread.id}
                  drawingId={drawingId}
                  thread={openThread}
                  detached={detachedIds.includes(openThread.id)}
                  readOnly={readOnly}
                  onClose={() => setOpenThreadId(null)}
                />
              </div>
            )
          )}
        </div>
      )}

      {panelOpen && (
        <CommentsPanel
          threads={listed}
          detachedIds={detachedIds}
          openThreadId={openThreadId}
          readOnly={readOnly}
          placing={placing}
          showResolved={showResolved}
          onShowResolvedChange={setShowResolved}
          onAdd={() => excalidrawAPI.setActiveTool(COMMENT_TOOL)}
          onSelect={focusThread}
          onClose={() => onPanelOpenChange(false)}
        />
      )}
    </>
  )
})

function ThreadPin({
  thread,
  detached,
  active,
  onClick,
}: {
  thread: CommentThread
  detached: boolean
  active: boolean
  onClick: () => void
}) {
  const first = thread.comments[0]
  const resolved = thread.resolvedAt !== null
  const count = thread.comments.length
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={[
        m.comments_pin_label({
          name: first ? authorName(first) : m.comments_former_member(),
          count,
        }),
        resolved && m.comments_pin_resolved(),
        thread.unread && m.comments_pin_unread(),
      ]
        .filter(Boolean)
        .join(", ")}
      aria-expanded={active}
      className={cn(
        // The bottom-left corner points at the anchor.
        "touch-target pointer-events-auto absolute flex size-8 -translate-y-full cursor-pointer items-center justify-center rounded-full rounded-bl-none bg-popover p-0.5 shadow-md ring-1 ring-border origin-bottom-left transition-transform hover:scale-110",
        active && "ring-2 ring-iris",
        resolved && "opacity-60",
        detached &&
          "ring-dashed outline-dashed outline-1 outline-muted-foreground",
      )}
    >
      {resolved ? (
        <CheckIcon className="size-4 text-muted-foreground" />
      ) : (
        <PersonAvatar person={first?.author ?? null} />
      )}
      {thread.unread && (
        <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-iris ring-2 ring-popover" />
      )}
    </button>
  )
}

function CommentsPanel({
  threads,
  detachedIds,
  openThreadId,
  readOnly,
  placing,
  showResolved,
  onShowResolvedChange,
  onAdd,
  onSelect,
  onClose,
}: {
  threads: CommentThread[]
  detachedIds: readonly string[]
  openThreadId: string | null
  readOnly: boolean
  placing: boolean
  showResolved: boolean
  onShowResolvedChange: (show: boolean) => void
  onAdd: () => void
  onSelect: (thread: CommentThread) => void
  onClose: () => void
}) {
  return (
    <aside
      aria-label={m.comments_title()}
      className="absolute top-[var(--canvas-top,4rem)] right-3 bottom-[var(--canvas-bottom,4rem)] z-10 flex w-80 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-lg bg-popover shadow-lg ring-1 ring-border animate-in fade-in-0 slide-in-from-right-4 duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:slide-in-from-right-0"
    >
      <div className="flex items-center gap-1 border-b border-border px-3 py-2 pointer-coarse:pr-0.5">
        <h2 className="flex-1 text-sm font-medium">{m.comments_title()}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={m.comments_close_panel()}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        {!readOnly && (
          <Button size="sm" disabled={placing} onClick={onAdd}>
            <MessageSquarePlusIcon />
            {m.comments_add()}
            <Kbd>C</Kbd>
          </Button>
        )}
        <label className="touch-target ml-auto flex cursor-pointer items-center gap-1.5 text-xs pointer-coarse:min-h-7 text-muted-foreground">
          <input
            type="checkbox"
            checked={showResolved}
            onChange={(event) => onShowResolvedChange(event.target.checked)}
            className="accent-iris"
          />
          {m.comments_show_resolved()}
        </label>
      </div>
      {threads.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">
          {readOnly ? m.comments_empty_readonly() : m.comments_empty()}
        </p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {threads.map((thread) => {
            const first = thread.comments[0]
            const replies = thread.comments.length - 1
            return (
              <li key={thread.id}>
                <button
                  type="button"
                  onClick={() => onSelect(thread)}
                  className={cn(
                    "flex w-full cursor-pointer gap-2 border-b border-border px-3 py-2.5 text-left hover:bg-accent",
                    thread.id === openThreadId && "bg-accent",
                    thread.resolvedAt && "text-muted-foreground",
                  )}
                >
                  <PersonAvatar person={first?.author ?? null} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-xs">
                      <span className="truncate font-medium">
                        {first ? authorName(first) : m.comments_former_member()}
                      </span>
                      <span className="shrink-0 text-muted-foreground">
                        {formatAgo(thread.lastActivityAt)}
                      </span>
                      {thread.unread && (
                        <span
                          role="img"
                          aria-label={m.comments_unread()}
                          className="ml-auto size-2 shrink-0 rounded-full bg-iris"
                        />
                      )}
                    </span>
                    <span className="line-clamp-2 text-sm break-words">
                      {first?.body}
                    </span>
                    {(replies > 0 ||
                      thread.resolvedAt ||
                      detachedIds.includes(thread.id)) && (
                      <span className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                        {replies > 0 && m.comments_replies({ count: replies })}
                        {thread.resolvedAt && (
                          <span className="flex items-center gap-1">
                            <CheckIcon className="size-3" />
                            {m.comments_resolved()}
                          </span>
                        )}
                        {detachedIds.includes(thread.id) && (
                          <span className="flex items-center gap-1">
                            <UnlinkIcon className="size-3" />
                            {m.comments_shape_deleted()}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}
