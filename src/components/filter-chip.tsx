import { X } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

/** The button inside a FilterChip that opens its options. */
export const FILTER_TRIGGER_CLASS =
  "touch-target flex h-full min-w-0 items-center gap-1.5 rounded-md px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** Wraps a filter's trigger. Once it is on, it reads as a chip with a clear button. */
export function FilterChip({
  label,
  active,
  onClear,
  children,
}: {
  label: string
  active: boolean
  onClear: () => void
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        "inline-flex h-8 min-w-0 items-center rounded-md border text-[13px] transition-colors duration-150",
        active
          ? "border-transparent bg-iris-muted font-medium text-iris-strong shadow-row-active"
          : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
      {active && (
        <button
          type="button"
          aria-label={m.settings_members_filter_clear({ filter: label })}
          onClick={onClear}
          className="touch-target flex h-full shrink-0 items-center rounded-r-md pr-2 opacity-70 pointer-coarse:w-11 pointer-coarse:justify-center pointer-coarse:pr-0 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" />
        </button>
      )}
    </span>
  )
}
