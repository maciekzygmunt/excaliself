import { useQuery } from "@tanstack/react-query"
import { useMatches, useParams } from "@tanstack/react-router"
import { FolderPlus, PanelLeft, Plus, Search } from "lucide-react"
import { type ComponentProps, useEffect, useRef, useState } from "react"
import { useCanEditSpace } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import { foldersQueryOptions } from "@/features/folders/queries"
import { useBrowsedSpace } from "@/features/spaces/browse"
import { PRIVATE_SPACE } from "@/features/spaces/space-ids"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useCommandPalette } from "./CommandPalette"
import { useCreateDialog } from "./CreateDialog"

type Page = {
  title: string
  /** On a folder page, where both create buttons create. */
  folder?: { id: string; name: string }
  canCreate: boolean
  /** Not on pages with a search field of their own. */
  search: boolean
  /** Forms and restores come first there, so create stays small and white. */
  quietCreate?: boolean
}

/** What the header shows for the open page. Null for a drawing. */
function usePage(): Page | null {
  const path = useMatches({ select: (matches) => matches.at(-1)?.fullPath })
  // The shell is the last match only at a wrong address.
  const notFound = useMatches({
    select: (matches) => matches.at(-1)?.routeId === "/_app",
  })
  const { id } = useParams({ strict: false })
  const { data: folders = [] } = useQuery(foldersQueryOptions())
  const browsedSpace = useBrowsedSpace() ?? PRIVATE_SPACE
  const canEdit = useCanEditSpace()

  switch (path) {
    case "/draw/":
      return {
        title: m.sidebar_home(),
        canCreate: canEdit(browsedSpace),
        search: true,
      }
    case "/drawings":
      return {
        title: m.sidebar_all_drawings(),
        canCreate: canEdit(browsedSpace),
        search: false,
      }
    case "/folder/$id": {
      const folder = folders.find((candidate) => candidate.id === id)
      if (!folder) return null
      return {
        title: folder.name,
        folder: { id: folder.id, name: folder.name },
        canCreate: canEdit(folder.space),
        search: false,
      }
    }
    case "/trash":
      return {
        title: m.sidebar_trash(),
        canCreate: true,
        search: true,
        quietCreate: true,
      }
  }
  if (path?.startsWith("/settings"))
    return {
      title: m.settings_title(),
      canCreate: true,
      search: true,
      quietCreate: true,
    }
  if (notFound) return { title: "", canCreate: false, search: false }
  return null
}

/**
 * Follows the page's scroll on phones. `pastTitle`: the large title is under
 * the bar. `down`: the last move was down, away from both ends of the page.
 */
function useScrolled() {
  const { isMobile } = useSidebar()
  const pathname = useMatches({ select: (matches) => matches.at(-1)?.pathname })
  const barRef = useRef<HTMLElement>(null)
  const [scrolled, setScrolled] = useState({ pastTitle: false, down: false })

  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname marks a new page
  useEffect(() => {
    if (!isMobile) return
    let last: number | null = null
    let down = false
    const update = () => {
      // Safari overshoots both ends.
      const y = Math.max(0, window.scrollY)
      const end = document.documentElement.scrollHeight - window.innerHeight
      // The first event of a page can be its restored position, not a move.
      last ??= y
      // A few pixels either way is not a change of mind.
      if (Math.abs(y - last) > 10) {
        down = y > last
        last = y
      }
      if (y < 24 || y > end - 24) down = false
      const title = document.querySelector("main h1")
      const bar = barRef.current
      const pastTitle =
        !!title &&
        !!bar &&
        title.getBoundingClientRect().bottom <=
          bar.getBoundingClientRect().bottom
      setScrolled((prev) =>
        prev.pastTitle === pastTitle && prev.down === down
          ? prev
          : { pastTitle, down },
      )
    }
    update()
    last = null
    window.addEventListener("scroll", update, { passive: true })
    return () => window.removeEventListener("scroll", update)
  }, [isMobile, pathname])

  return { ...scrolled, barRef }
}

const FLOATING_CLASS =
  "pointer-events-auto h-12 touch-manipulation rounded-xl shadow-popover"

/**
 * The header of every page but the canvas, on phones only: a slim sticky bar,
 * and search and "New drawing" floating by the thumb. Mounted once in the
 * shell: it sticks to the window, and focus finds its sidebar button again
 * after a navigation.
 */
export function PhoneHeader() {
  const page = usePage()
  const { pastTitle, down, barRef } = useScrolled()
  const { toggleSidebar } = useSidebar()
  const { openCreateDrawingDialog, openCreateFolderDialog } = useCreateDialog()
  const { openCommandPalette } = useCommandPalette()
  if (!page) return null
  const { title, folder, canCreate, search, quietCreate } = page

  return (
    <>
      <header
        ref={barRef}
        className={cn(
          "sticky top-0 z-30 border-b pt-[env(safe-area-inset-top)] transition-[border-color,background-color] duration-150 md:hidden",
          pastTitle
            ? "border-border bg-panel/90 backdrop-blur-md"
            : "border-transparent bg-panel",
        )}
      >
        <div className="flex h-12 items-center px-1">
          <BarButton aria-label={m.sidebar_open()} onClick={toggleSidebar}>
            <PanelLeft />
          </BarButton>
          <span
            aria-hidden
            className={cn(
              "min-w-0 flex-1 truncate px-1 text-[15px] font-semibold tracking-[-0.01em] transition-[opacity,translate] duration-150 ease-out",
              !pastTitle && "opacity-0 motion-safe:translate-y-1",
            )}
          >
            {title}
          </span>
          {folder && canCreate && (
            <BarButton
              aria-label={m.sidebar_new_folder()}
              onClick={() => openCreateFolderDialog(folder)}
            >
              <FolderPlus />
            </BarButton>
          )}
        </div>
      </header>
      {/* Hidden while scrolling down to read, and under the selection bar. */}
      <div
        data-phone-actions
        inert={down}
        className={cn(
          "pointer-events-none fixed right-4 bottom-[calc(env(safe-area-inset-bottom)+16px)] z-20 flex gap-2 transition-[translate,opacity] duration-200 ease-enter group-has-[[data-selection-bar]]/sidebar-wrapper:hidden md:hidden",
          down &&
            "opacity-0 motion-safe:translate-y-[calc(100%+env(safe-area-inset-bottom)+16px)]",
        )}
      >
        {search && (
          <Button
            aria-label={m.sidebar_search()}
            onClick={openCommandPalette}
            className={cn(FLOATING_CLASS, "w-12")}
          >
            <Search className="size-[18px] text-muted-foreground" />
          </Button>
        )}
        {canCreate && (
          <Button
            variant={quietCreate ? "default" : "primary"}
            aria-label={m.sidebar_new_drawing()}
            onClick={() => openCreateDrawingDialog(folder)}
            className={cn(
              FLOATING_CLASS,
              quietCreate ? "w-12" : "px-4 has-[>svg]:pr-4.5 has-[>svg]:pl-3.5",
            )}
          >
            <Plus
              className={cn("size-[18px]", quietCreate && "text-iris")}
              strokeWidth={2.5}
            />
            {!quietCreate && m.sidebar_new_drawing()}
          </Button>
        )}
      </div>
    </>
  )
}

/** A quiet icon in a 44 px touch area. */
function BarButton(props: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className="flex size-11 shrink-0 touch-manipulation items-center justify-center rounded-lg text-muted-foreground outline-none transition-[background-color,color,scale] duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96] active:bg-accent active:text-foreground motion-reduce:active:scale-100 [&_svg]:size-[18px]"
      {...props}
    />
  )
}
