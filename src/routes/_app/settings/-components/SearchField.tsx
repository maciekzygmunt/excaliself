import { Search, X } from "lucide-react"
import type { Ref } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

/** The people filter in Members and the space dialog. Esc clears it. */
export function SearchField({
  value,
  onChange,
  label,
  className,
  autoFocus,
  ref,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  className?: string
  autoFocus?: boolean
  ref?: Ref<HTMLInputElement>
}) {
  return (
    <div className={cn("relative", className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        ref={ref}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !value) return
          // Or the dialog around it would close.
          e.stopPropagation()
          onChange("")
        }}
        placeholder={label}
        aria-label={label}
        className="h-8 pr-7 pl-8 pointer-coarse:pr-10 placeholder:text-muted-foreground"
      />
      {value && (
        <button
          type="button"
          aria-label={m.settings_clear_search()}
          onClick={() => onChange("")}
          className="touch-target absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}
