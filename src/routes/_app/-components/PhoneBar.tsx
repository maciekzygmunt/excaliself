import { useQueryClient } from "@tanstack/react-query"
import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router"
import {
  Check,
  ChevronLeft,
  Cloud,
  CloudAlert,
  CloudOff,
  Eye,
  Loader2,
  type LucideIcon,
  Trash2,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { ConnectionStatus } from "@/features/collab/use-room"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { isSharedSpace } from "@/features/spaces/space-ids"
import { type SaveStatusStore, useSaveStatus } from "@/hooks/use-auto-save"
import { useDelayedVisible } from "@/hooks/use-delayed-visible"
import { useOnline } from "@/hooks/use-online"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { UnreadBadge } from "./comments/CommentsButton"

type SaveState = {
  saveStatus: SaveStatusStore
  /** Nothing saves until the member acts: a damaged scene, or no room. */
  savingStopped: boolean
  /** Edits a live drawing's Room doesn't have. */
  unsaved: boolean
  onDevice: boolean
  connection: ConnectionStatus
}

type Props = SaveState & {
  drawingId: string
  name: string
  trashed: boolean
  canEdit: boolean
  onRename: (name: string) => void
}

const PRESS =
  "touch-manipulation rounded-lg outline-none transition-[background-color,color,scale] duration-150 focus-visible:ring-2 focus-visible:ring-ring active:bg-accent"
const ICON_BUTTON = cn(
  PRESS,
  "relative flex h-11 w-10 shrink-0 items-center justify-center active:scale-[0.97] motion-reduce:active:scale-100",
)
const NAME_BOX =
  "flex h-11 min-w-0 flex-1 flex-col justify-center px-1.5 text-left"

/**
 * The drawing's name and save status in Excalidraw's phone layout. Rendered
 * into its top row, before its menu button; styles.css makes that row one bar.
 */
export function PhoneBar({
  drawingId,
  name,
  trashed,
  canEdit,
  onRename,
  ...saveState
}: Props) {
  const back = useBack(drawingId, trashed)
  return (
    <div
      // Excalidraw fits content below UI marked like this.
      data-viewport-ui="top"
      className="flex h-12 min-w-0 flex-1 items-center font-(family-name:--font-sans)"
    >
      <button
        type="button"
        aria-label={m.drawing_back()}
        onClick={back}
        className={cn(ICON_BUTTON, "text-foreground")}
      >
        <ChevronLeft className="size-5" />
      </button>
      {trashed ? (
        <div className={NAME_BOX}>
          <Name name={name} />
          <StatusLine icon={Trash2} text={m.sidebar_trash()} />
        </div>
      ) : canEdit ? (
        <EditableName name={name} onRename={onRename} {...saveState} />
      ) : (
        <ViewOnlyName name={name} />
      )}
      {/* Over the corner of the button next in the row: Excalidraw's menu,
          where Comments is. */}
      <div className="pointer-events-none relative z-[1] self-stretch">
        <UnreadBadge
          drawingId={drawingId}
          standalone
          className="absolute top-0.5 -right-[46px] ring-2 ring-(--default-bg-color)"
        />
      </div>
    </div>
  )
}

/** Back to where you came from; on a fresh link, to the list it is in. */
function useBack(drawingId: string, trashed: boolean) {
  const { history } = useRouter()
  const canGoBack = useCanGoBack()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  return () => {
    if (canGoBack) return history.back()
    if (trashed) return navigate({ to: "/trash" })
    const drawing = queryClient
      .getQueryData(drawingsQueryOptions().queryKey)
      ?.find(({ id }) => id === drawingId)
    if (drawing?.folderId)
      return navigate({ to: "/folder/$id", params: { id: drawing.folderId } })
    return navigate({
      to: "/drawings",
      search:
        drawing && isSharedSpace(drawing.space) ? { space: drawing.space } : {},
    })
  }
}

type Status = {
  icon: LucideIcon
  text: string
  alert?: boolean
  spin?: boolean
}

function useStatus({
  saveStatus,
  savingStopped,
  unsaved,
  onDevice,
  connection,
}: SaveState): Status {
  const online = useOnline()
  const { saving, failed } = useSaveStatus(saveStatus)
  // Most saves are over before anyone could read "Saving".
  const slow = useDelayedVisible(saving, 500)
  const notSaved: Status = {
    icon: CloudAlert,
    text: m.drawing_not_saved(),
    alert: true,
  }
  if (savingStopped) return notSaved
  if (connection === "reconnecting")
    return {
      icon: Loader2,
      text: unsaved ? m.collab_reconnecting_unsaved() : m.collab_reconnecting(),
      spin: true,
    }
  if (onDevice) return { icon: CloudOff, text: m.drawing_on_device() }
  // Offline, a save waits for the network instead of failing.
  if (unsaved || failed || (saving && !online)) return notSaved
  if (slow) return { icon: Loader2, text: m.drawing_saving(), spin: true }
  return { icon: Cloud, text: m.drawing_saved() }
}

function Name({ name }: { name: string }) {
  return (
    <span className="block truncate text-[13px] leading-[17px] font-semibold tracking-[-0.01em] text-foreground">
      {name || m.drawings_untitled()}
    </span>
  )
}

function StatusLine({ icon: Icon, text, alert, spin }: Status) {
  return (
    <span
      // A new status fades in.
      key={text}
      className={cn(
        "flex min-w-0 items-center gap-1 text-[11px] leading-[14px] animate-in fade-in-0 duration-200",
        alert ? "font-medium text-destructive" : "text-muted-foreground",
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "size-3 shrink-0",
          spin && "animate-spin motion-reduce:animate-none",
        )}
      />
      <span className="truncate">{text}</span>
    </span>
  )
}

/** Nothing to rename here, so a tap says why. */
function ViewOnlyName({ name }: { name: string }) {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        // Tooltips ignore touch, so a tap opens it here.
        closeOnClick={false}
        onClick={() => setOpen(true)}
        aria-description={m.drawing_view_only_hint()}
        className={cn(PRESS, NAME_BOX)}
      >
        <Name name={name} />
        <StatusLine icon={Eye} text={m.drawing_view_only()} />
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-(--available-width)">
        {m.drawing_view_only_hint()}
      </TooltipContent>
    </Tooltip>
  )
}

/** The name with its save status. A tap opens a field over the whole bar. */
function EditableName({
  name,
  onRename,
  ...saveState
}: SaveState & Pick<Props, "name" | "onRename">) {
  const status = useStatus(saveState)
  const [renaming, setRenaming] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        title={m.rename_drawing_title()}
        onClick={() => {
          // Focus in the same tap, or iOS keeps the keyboard closed.
          flushSync(() => setRenaming(true))
          input.current?.focus()
        }}
        className={cn(PRESS, NAME_BOX)}
      >
        <Name name={name} />
        <StatusLine {...status} />
      </button>
      {/* Outside the button, whose content isn't announced as it changes. */}
      <span role="status" className="sr-only">
        {status.text}
      </span>
      {renaming && (
        <RenameField
          ref={input}
          name={name}
          onDone={(next) => {
            if (next !== name) onRename(next)
            setRenaming(false)
          }}
        />
      )}
    </>
  )
}

function RenameField({
  ref,
  name,
  onDone,
}: {
  ref: React.RefObject<HTMLInputElement | null>
  name: string
  /** Called with the old name when it is cancelled or left empty. */
  onDone: (name: string) => void
}) {
  // Until it is edited, the field follows a rename made elsewhere.
  const [value = name, setValue] = useState<string>()
  const field = useRef<HTMLDivElement>(null)
  // A tap on the canvas doesn't move focus, so it wouldn't leave the field.
  useEffect(() => {
    const onPointerDown = ({ target }: PointerEvent) => {
      if (!field.current?.contains(target as Node)) ref.current?.blur()
    }
    window.addEventListener("pointerdown", onPointerDown, true)
    return () => window.removeEventListener("pointerdown", onPointerDown, true)
  }, [ref])
  return (
    <div
      ref={field}
      className="absolute inset-x-0 bottom-0 z-10 flex h-12 items-center gap-1 bg-(--default-bg-color) pr-1 pl-3 animate-in fade-in-0 duration-150"
    >
      <input
        ref={ref}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        // Leaving the field saves. Escape restores the name first, so there
        // is nothing to save. Keys that belong to an IME are left alone.
        onBlur={(event) => onDone(event.currentTarget.value.trim() || name)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === "Escape") flushSync(() => setValue(undefined))
          if (event.key === "Escape" || event.key === "Enter")
            event.currentTarget.blur()
        }}
        aria-label={m.rename_drawing_title()}
        enterKeyHint="done"
        autoComplete="off"
        spellCheck={false}
        // 16 px, or iOS zooms the page in on focus.
        className="h-10 min-w-0 flex-1 rounded-lg border border-transparent bg-well px-3 text-base font-medium text-foreground shadow-well outline-none focus:border-iris"
      />
      <button
        type="button"
        aria-label={m.settings_done()}
        // The blur saves.
        onClick={() => ref.current?.blur()}
        className={cn(ICON_BUTTON, "w-11 text-iris")}
      >
        <Check className="size-5" />
      </button>
    </div>
  )
}
