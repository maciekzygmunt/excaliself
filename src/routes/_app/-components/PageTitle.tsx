import { SpaceLabel } from "@/components/space-label"
import type { Space } from "@/features/spaces/space-ids"
import { cn } from "@/lib/utils"

/**
 * The phone spacing of a page under the PhoneHeader. The bottom leaves room to
 * scroll the last row above the floating buttons.
 */
export const PHONE_PAGE_CLASS =
  "max-md:px-4 max-md:pt-1 max-md:pb-[calc(env(safe-area-inset-bottom)+88px)]"

/** The large phone title. It fades into the bar once scrolled past. */
export const PHONE_TITLE_CLASS =
  "max-md:line-clamp-4 max-md:text-[22px] max-md:leading-7 max-md:tracking-[-0.02em] max-md:text-balance max-md:wrap-anywhere max-md:hyphens-auto"

/** A page's title: large on phones, with the browsed space above it. */
export function PageTitle({
  space,
  className,
  children,
}: {
  space?: Space | null
  className?: string
  children: string
}) {
  return (
    <div className={className}>
      {space && (
        <SpaceLabel
          space={space}
          className="min-h-7 max-w-none gap-1.5 text-[13px] wrap-anywhere text-muted-foreground md:hidden [&_span]:whitespace-normal"
        />
      )}
      <h1
        className={cn(
          "text-sm font-semibold tracking-[-0.01em] text-foreground",
          PHONE_TITLE_CLASS,
        )}
      >
        {children}
      </h1>
    </div>
  )
}
