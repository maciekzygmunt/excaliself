import { Link } from "@tanstack/react-router"
import { Star, StarOff } from "lucide-react"
import { memo } from "react"
import { ListMotion } from "@/components/list-motion"
import { LiveCountChip } from "@/components/live-badge"
import {
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import type { LiveDrawing } from "@/features/collab/live"
import { useToggleStarDrawing } from "@/features/drawings/mutations"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import type { Drawing } from "./tree"

// Shows nothing until the first star exists — the section never shows empty. The
// rest of the pane makes room when a row comes or goes.
export function StarredSection({
  drawings,
  activeId,
  live,
}: {
  drawings: Drawing[]
  /** The open drawing. */
  activeId: string | undefined
  live: ReadonlyMap<string, LiveDrawing>
}) {
  const starred = drawings.filter((d) => d.starred)

  return (
    <ListMotion ids={starred.map((drawing) => drawing.id)}>
      {starred.length > 0 && (
        <div className="pt-1">
          <div data-motion-id="starred" className="pt-1 pb-0.5 pl-4">
            <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-faint-foreground">
              {m.sidebar_starred()}
            </span>
          </div>
          <SidebarMenu className="gap-0 px-2">
            {starred.map((drawing) => (
              <StarredItem
                key={drawing.id}
                drawing={drawing}
                isActive={drawing.id === activeId}
                live={live.get(drawing.id) ?? null}
              />
            ))}
          </SidebarMenu>
        </div>
      )}
    </ListMotion>
  )
}

const StarredItem = memo(function StarredItem({
  drawing,
  isActive,
  live,
}: {
  drawing: Drawing
  isActive: boolean
  live: LiveDrawing | null
}) {
  const starMutation = useToggleStarDrawing()

  return (
    <SidebarMenuItem data-motion-id={drawing.id} className="group/starred-row">
      <SidebarMenuButton
        render={<Link to="/draw/$id" params={{ id: drawing.id }} />}
        isActive={isActive}
        className={cn(
          // Always reserve the unstar action's slot so long names and the
          // live chip never run under it when it's revealed.
          "h-auto cursor-pointer gap-1.5 px-2 py-1.5 pr-7! text-[13px] pointer-coarse:pr-9! [&>svg]:size-auto",
          "data-[active=true]:bg-iris-muted data-[active=true]:font-medium data-[active=true]:text-iris-strong data-[active=true]:shadow-row-active",
        )}
      >
        <Star
          data-motion-star
          className={cn(
            "h-3.25! w-3.25! shrink-0 transition-colors",
            // Stars wear the accent even at rest — one of iris's few jobs.
            "fill-iris text-iris",
          )}
        />
        <span className="truncate transition-colors">{drawing.name}</span>
        <LiveCountChip
          live={live}
          className="ml-auto animate-in fade-in-0 duration-200"
        />
      </SidebarMenuButton>

      <SidebarMenuAction
        aria-label={m.sidebar_unstar_named({ name: drawing.name })}
        className="text-muted-foreground/30 md:pointer-fine:opacity-0 group-hover/starred-row:opacity-100 group-focus-within/starred-row:opacity-100 [&>svg]:size-auto"
        onClick={() =>
          starMutation.mutate({ data: { id: drawing.id, starred: false } })
        }
      >
        <StarOff className="h-3.5! w-3.5!" />
      </SidebarMenuAction>
    </SidebarMenuItem>
  )
})
