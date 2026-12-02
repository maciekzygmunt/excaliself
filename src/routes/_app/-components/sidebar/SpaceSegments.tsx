// The sidebar's Private | shared space control, ported 1:1 from prototype
// variant A: a trough with a sliding pill. Each segment is also a drop
// target, and holding a drag over the inactive one spring-loads the switch.
// With more than one shared space, a menu on the shared side picks which.

import { useQuery } from "@tanstack/react-query"
import { Check, ChevronDown } from "lucide-react"
import { spaceIcon } from "@/components/space-icon"
import {
  sharedSpaceName,
  useSharedSpaces,
  useSpaceInfo,
} from "@/components/space-label"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { liveDrawingsQueryOptions } from "@/features/collab/queries"
import { isFileDrag } from "@/features/drawings/file-drop"
import { PRIVATE_SPACE, type Space } from "@/features/spaces/space-ids"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useActiveSpace } from "../ActiveSpace"
import { useSpringLoad } from "./space-gestures"
import type { DropTarget } from "./tree"
import { useSidebarDnD } from "./use-sidebar-dnd"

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
  const sharedSpaces = useSharedSpaces()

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
        <Segment space={PRIVATE_SPACE} active={activeSpace === PRIVATE_SPACE} />
        <div className="relative z-10 grid">
          <Segment
            space={sharedSpace}
            active={activeSpace === sharedSpace}
            liveCount={sharedLive}
            withPicker={sharedSpaces.length > 1}
          />
          {sharedSpaces.length > 1 && <SpacePicker sharedSpace={sharedSpace} />}
        </div>
      </div>
    </div>
  )
}

/** The shared side's menu: which of the member's shared spaces it shows. */
function SpacePicker({ sharedSpace }: { sharedSpace: string }) {
  const sharedSpaces = useSharedSpaces()
  const { setActiveSpace } = useActiveSpace()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={m.spaces_pick()}
        // Above the segment button, which also has z-10.
        className="absolute top-0 right-0 bottom-0 z-20 flex w-6 items-center justify-center rounded-[5px] text-muted-foreground/60 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-iris-ring"
      >
        <ChevronDown className="h-3 w-3" strokeWidth={2.25} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {sharedSpaces.map((space) => {
          const Icon = spaceIcon(space)
          const current = space.id === sharedSpace
          return (
            <DropdownMenuItem
              key={space.id}
              aria-current={current || undefined}
              onClick={() => setActiveSpace(space.id)}
              className={cn(current && "bg-accent/60")}
            >
              <Icon className="text-muted-foreground" strokeWidth={2.25} />
              <span className="flex-1 truncate">{sharedSpaceName(space)}</span>
              {current && <Check className="text-iris" strokeWidth={2.5} />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Segment({
  space,
  active,
  liveCount = 0,
  withPicker = false,
}: {
  space: Space
  active: boolean
  liveCount?: number
  /** Leaves room on the right for the SpacePicker trigger. */
  withPicker?: boolean
}) {
  const { setActiveSpace } = useActiveSpace()
  const { dragItem, dropTarget, canDrop, onDragOver, onDragLeave, onDrop } =
    useSidebarDnD()
  const target: DropTarget = { type: "root", space }
  const spring = useSpringLoad(() => setActiveSpace(space))
  const droppable = dragItem !== null && canDrop(dragItem, target)
  const invited = droppable && dragItem.space !== space
  // The drop target is set only for a drop the segment takes.
  const over = dropTarget?.type === "root" && dropTarget.space === space
  const { label, icon: Icon } = useSpaceInfo()(space)

  return (
    <button
      type="button"
      onClick={() => setActiveSpace(space)}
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
        "relative z-10 flex min-w-0 items-center justify-center gap-1.5 rounded-[5px] py-1 text-[12px] font-medium transition-colors",
        withPicker && "pr-5 pl-1",
        active
          ? "text-foreground"
          : "text-muted-foreground/70 hover:text-muted-foreground",
        invited && !over && "ring-1 ring-iris-ring",
        over && "bg-iris-muted text-iris-strong ring-2 ring-iris-ring",
      )}
    >
      <Icon
        className={cn(
          "h-3 w-3",
          active ? "text-iris" : "text-muted-foreground/50",
        )}
        strokeWidth={2.25}
      />
      <span className="truncate">{label}</span>
      {liveCount > 0 && (
        <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-live-muted px-1 text-[10px] font-semibold text-live tabular-nums">
          {liveCount}
        </span>
      )}
    </button>
  )
}
