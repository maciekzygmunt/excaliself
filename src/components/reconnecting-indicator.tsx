// A status, not a warning: edits keep landing and the rejoin merges them, so
// there is no Retry button. It says when some wait for that.

import type { ConnectionStatus } from "@/features/collab/use-room"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

/** "Not saved" alone: the Room's answer is late, or it refuses the edits. */
const connectionText = (status: ConnectionStatus, unsaved: boolean) => {
  if (status !== "reconnecting") return m.drawing_not_saved()
  return unsaved ? m.collab_reconnecting_unsaved() : m.collab_reconnecting()
}

export function ReconnectingIndicator({
  status,
  unsaved,
  className,
}: {
  status: ConnectionStatus
  unsaved: boolean
  className?: string
}) {
  if (status !== "reconnecting" && !unsaved) return null

  return (
    <div
      role="status"
      className={cn(
        "flex h-(--lg-button-size) items-center gap-2 rounded-(--border-radius-lg) bg-(--island-bg-color) px-3 shadow-(--shadow-island)",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-500 motion-reduce:animate-none"
      />
      <span className="text-[0.8125rem] font-medium text-(--color-gray-60)">
        {connectionText(status, unsaved)}
      </span>
    </div>
  )
}

/**
 * For Excalidraw's phone layout, which has no footer: over the top of the
 * canvas. Rendered inside `<Excalidraw>`.
 */
export function PhoneReconnecting(props: {
  status: ConnectionStatus
  unsaved: boolean
}) {
  return (
    <div className="pointer-events-none absolute inset-x-4 top-[calc(var(--phone-safe-top,0px)+3.5rem)] z-10 hidden justify-center [.excalidraw--mobile_&]:flex">
      <ReconnectingIndicator {...props} />
    </div>
  )
}
