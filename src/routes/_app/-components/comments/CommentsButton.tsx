// Opens the comments panel. The badge counts unread open threads, else open
// ones.

import { useQuery } from "@tanstack/react-query"
import { MessageSquareIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { commentThreadsQueryOptions } from "@/features/comments/queries"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

export function useCommentCounts(drawingId: string) {
  const { data: threads = [] } = useQuery(commentThreadsQueryOptions(drawingId))
  const open = threads.filter((thread) => thread.resolvedAt === null)
  return {
    open: open.length,
    // Resolved threads are done and hidden, so they don't ask to be read.
    unread: open.filter((thread) => thread.unread).length,
  }
}

/** The unread count for phones, where Comments is in the main menu. */
export function UnreadBadge({
  drawingId,
  standalone,
  className,
}: {
  drawingId: string
  /** Without "Comments" next to it, so it says what it counts. */
  standalone?: boolean
  className?: string
}) {
  const { unread } = useCommentCounts(drawingId)
  if (unread === 0) return null
  return (
    <span
      {...(standalone && {
        role: "img",
        "aria-label": m.comments_button_unread({ count: unread }),
      })}
      className={cn(
        "flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground tabular-nums animate-in fade-in-0 zoom-in-75 duration-150 motion-reduce:zoom-in-100",
        className,
      )}
    >
      {unread > 9 ? "9+" : unread}
    </span>
  )
}

export function CommentsButton({
  drawingId,
  active,
  onClick,
  className,
}: {
  drawingId: string
  active: boolean
  onClick: () => void
  className?: string
}) {
  const { open, unread } = useCommentCounts(drawingId)
  const count = unread || open
  const label =
    unread > 0
      ? m.comments_button_unread({ count: unread })
      : open > 0
        ? m.comments_button_open({ count: open })
        : m.comments_title()
  return (
    <Button
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={m.comments_title()}
      className={cn("relative gap-1.5 px-2.5", className)}
    >
      <MessageSquareIcon className="h-3.5 w-3.5" />
      {count > 0 && (
        <span
          className={cn(
            "min-w-4 rounded-full px-1 text-[11px] leading-4 tabular-nums",
            unread > 0
              ? "bg-primary text-primary-foreground"
              : "bg-muted text-muted-foreground",
          )}
        >
          {count}
        </span>
      )}
    </Button>
  )
}
