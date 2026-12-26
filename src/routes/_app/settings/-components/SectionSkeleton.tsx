import { Skeleton } from "@/components/ui/skeleton"

/**
 * Stands in for a Settings section while its loader runs: a header and a few
 * rows. It fades in, so a short wait doesn't flash it.
 */
export function SectionSkeleton() {
  return (
    <div className="animate-in fade-in-0 duration-200">
      <div className="mb-4 flex flex-col gap-1.5">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-3 w-56 max-w-full" />
      </div>
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          className="flex flex-col gap-1.5 border-border/60 py-2.5 not-first:border-t"
        >
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3 w-44" />
        </div>
      ))}
    </div>
  )
}
