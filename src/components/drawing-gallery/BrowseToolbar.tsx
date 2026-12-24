import { ArrowUpDown, Search } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { SORT_LABELS, SORT_ORDERS, type SortOrder } from "./browse"

/**
 * The gallery toolbar (spec §5.2): on-page search — the app's only inline
 * filter — and a sort dropdown. All drawings adds its folder filter between them.
 */
export function BrowseToolbar({
  query,
  onQueryChange,
  folderFilter,
  sort,
  onSortChange,
}: {
  query: string
  onQueryChange: (query: string) => void
  folderFilter?: ReactNode
  sort: SortOrder
  onSortChange: (sort: SortOrder) => void
}) {
  const sortLabel = SORT_LABELS[sort]()

  return (
    <div
      // With a filter, the search gets a row of its own until there is room.
      className={cn(
        "flex items-center gap-2",
        folderFilter && "max-lg:flex-wrap",
      )}
    >
      <div className="relative w-full max-w-xs">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground/60" />
        <Input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={m.gallery_search_placeholder()}
          aria-label={m.gallery_search_label()}
          className="h-8 pl-8 text-sm"
        />
      </div>

      <div
        className={cn(
          "contents",
          folderFilter && "max-lg:flex max-lg:w-full max-lg:gap-2",
        )}
      >
        {folderFilter}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                aria-label={m.gallery_sort_label({ order: sortLabel })}
                className="ml-auto text-muted-foreground hover:text-foreground"
              />
            }
          >
            <ArrowUpDown className="h-4 w-4" />
            {sortLabel}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={sort}
              onValueChange={(value) => onSortChange(value as SortOrder)}
            >
              {SORT_ORDERS.map((order) => (
                // closeOnClick: Base UI radio items keep the menu open by
                // default; picking a sort order should dismiss it
                <DropdownMenuRadioItem key={order} value={order} closeOnClick>
                  {SORT_LABELS[order]()}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
