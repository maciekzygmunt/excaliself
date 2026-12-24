import { Eye } from "lucide-react"
import { useState } from "react"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { m } from "@/paraglide/messages"

/** Says why the editing tools are missing in a space the member can only view. */
export function ViewOnlyLabel() {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        // Tooltips ignore touch, so a tap opens it here.
        closeOnClick={false}
        onClick={() => setOpen(true)}
        aria-description={m.drawing_view_only_hint()}
        className="flex h-(--lg-button-size) in-[.excalidraw--mobile]:h-(--mobile-action-button-size) shrink-0 cursor-default items-center gap-1.5 whitespace-nowrap rounded-(--border-radius-lg) bg-(--color-surface-low) px-2.5 text-xs font-(--ui-font) text-(--color-on-surface) ring-1 ring-(--color-surface-lowest) outline-none animate-in fade-in-0 duration-200 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:animate-none"
      >
        <Eye className="h-3.5 w-3.5" />
        {m.drawing_view_only()}
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-(--available-width)">
        {m.drawing_view_only_hint()}
      </TooltipContent>
    </Tooltip>
  )
}
