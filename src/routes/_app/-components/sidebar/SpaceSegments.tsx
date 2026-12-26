import { useQuery } from "@tanstack/react-query"
import { useSpaceInfo } from "@/components/space-label"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { liveDrawingsQueryOptions } from "@/features/collab/queries"
import { isFileDrag } from "@/features/drawings/file-drop"
import type { SharedSpace } from "@/features/spaces/shared-spaces"
import { PRIVATE_SPACE, type Space } from "@/features/spaces/space-ids"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useActiveSpace } from "../ActiveSpace"
import { useSpringLoad } from "./space-gestures"
import type { DropTarget } from "./tree"
import { useSidebarDnDHandlers, useSidebarDnDState } from "./use-sidebar-dnd"

export function SpaceSegments({
  activeSpace,
  sharedSpace,
}: {
  activeSpace: Space
  sharedSpace: string
}) {
  const { data: sharedLive = 0 } = useQuery({
    ...liveDrawingsQueryOptions(),
    select: (live) => live.spaceCounts[sharedSpace] ?? 0,
  })

  return (
    <div className="px-2 pb-1">
      <div
        data-tour="spaces"
        className="relative grid grid-cols-2 rounded-md bg-well p-0.5 shadow-well"
      >
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)] rounded-[5px] bg-keycap-from shadow-keycap transition-transform duration-200 ease-out motion-reduce:transition-none",
            activeSpace !== PRIVATE_SPACE && "translate-x-full",
          )}
        />
        <SpaceButton
          space={PRIVATE_SPACE}
          active={activeSpace === PRIVATE_SPACE}
        />
        <SpaceButton
          space={sharedSpace}
          active={activeSpace === sharedSpace}
          liveCount={sharedLive}
        />
      </div>
    </div>
  )
}

/** The icon column scrolls independently of the current space's tree. */
export function SpaceRail({
  activeSpace,
  spaces,
}: {
  activeSpace: Space
  spaces: SharedSpace[]
}) {
  const { data: counts } = useQuery({
    ...liveDrawingsQueryOptions(),
    select: (live) => live.spaceCounts,
  })
  return (
    <nav
      aria-label={m.spaces_pick()}
      data-tour="spaces"
      className="flex w-11 shrink-0 flex-col items-center gap-1.5 overflow-y-auto overscroll-contain border-r border-hairline bg-well py-2.5 [scrollbar-width:none] pointer-coarse:gap-2.5 pointer-coarse:overflow-x-hidden"
    >
      <SpaceButton
        rail
        space={PRIVATE_SPACE}
        active={activeSpace === PRIVATE_SPACE}
      />
      <div className="my-0.5 h-px w-6 shrink-0 bg-border" />
      {spaces.map(({ id }) => (
        <SpaceButton
          key={id}
          rail
          space={id}
          active={activeSpace === id}
          liveCount={counts?.[id]}
        />
      ))}
    </nav>
  )
}

// Following a drawing link can activate a space outside the visible rail.
function revealSpace(button: HTMLButtonElement | null) {
  button?.scrollIntoView?.({ block: "nearest" })
}

// Both layouts accept drops and switch panes after a short drag hover.
function SpaceButton({
  space,
  active,
  liveCount = 0,
  rail = false,
}: {
  space: Space
  active: boolean
  liveCount?: number
  rail?: boolean
}) {
  const { setActiveSpace } = useActiveSpace()
  const { dragItem, dropTarget, canDrop } = useSidebarDnDState()
  const { onDragOver, onDragLeave, onDrop } = useSidebarDnDHandlers()
  const target: DropTarget = { type: "root", space }
  const spring = useSpringLoad(() => setActiveSpace(space))
  const droppable = dragItem !== null && canDrop(dragItem, target)
  const invited = droppable && dragItem.space !== space
  // The drop target is set only for a drop the segment takes.
  const over = dropTarget?.type === "root" && dropTarget.space === space
  const { label, icon: Icon } = useSpaceInfo()(space)

  const button = (
    <button
      ref={rail && active ? revealSpace : undefined}
      type="button"
      onClick={() => setActiveSpace(space)}
      // The rail has a tooltip.
      title={rail ? undefined : label}
      aria-pressed={active}
      onDragOver={(e) => {
        onDragOver(target)(e)
        if ((droppable || (!dragItem && isFileDrag(e))) && !active) spring.arm()
      }}
      onDragLeave={() => {
        onDragLeave()
        spring.disarm()
      }}
      onDrop={(e) => {
        spring.disarm()
        onDrop(target)(e)
      }}
      className={cn(
        "relative flex min-w-0 items-center justify-center font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        rail
          ? "touch-target size-8.5 shrink-0 rounded-lg text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          : "z-10 gap-1.5 rounded-[5px] py-1 pointer-coarse:min-h-9 text-[12px] text-muted-foreground hover:text-foreground",
        active && "text-foreground",
        rail && active && "bg-keycap-from shadow-keycap hover:bg-keycap-from",
        invited && !over && "ring-1 ring-iris-ring",
        over && "bg-iris-muted text-iris-strong ring-2 ring-iris-ring",
      )}
    >
      <Icon
        className={cn(
          rail ? "pointer-events-none size-4.25" : "size-3",
          active && "text-iris",
          !active && !rail && "text-muted-foreground/50",
        )}
        strokeWidth={rail ? 1.85 : 2.25}
      />
      <span className={rail ? "sr-only" : "truncate"}>{label}</span>
      {liveCount > 0 && (
        <span
          className={cn(
            "flex h-4 min-w-4 items-center justify-center rounded-full bg-live-muted px-1 text-[10px] font-semibold text-live tabular-nums",
            rail &&
              "pointer-events-none absolute -top-1 -right-1 bg-sidebar ring-1 ring-sidebar before:absolute before:inset-0 before:rounded-full before:bg-live-muted",
          )}
        >
          {liveCount}
        </span>
      )}
    </button>
  )

  if (!rail) return button
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="right" className="max-w-60 wrap-anywhere">
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
