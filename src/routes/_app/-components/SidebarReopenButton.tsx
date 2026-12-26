import { useMatchRoute } from "@tanstack/react-router"
import { PanelLeft } from "lucide-react"
import { KEYCAP_CLASS } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

// Desktop's floating panel toggle in the content area's top-left; phones have
// the PhoneHeader. Shown only while the sidebar is collapsed — once it's open,
// closing is handled from the sidebar itself (issue app-shell-fixes/01).
// Rendered once in the shell so Home, All drawings, and future non-draw pages
// are all covered. The draw page portals its own toggle into Excalidraw's
// top-left menu (TopLeftControls), so this button bows out there to avoid
// doubling up. A drawing that failed to load has no such toggle, so its error
// page renders this one with `failedDrawing`, for phones too.
export function SidebarReopenButton({
  failedDrawing = false,
}: {
  failedDrawing?: boolean
}) {
  const { state, isMobile, toggleSidebar } = useSidebar()
  const matchRoute = useMatchRoute()

  const isDrawing = matchRoute({ to: "/draw/$id" }) !== false
  if (isDrawing !== failedDrawing) return null

  // On phones `state` keeps tracking the desktop sidebar.
  if (isMobile ? !failedDrawing : state !== "collapsed") return null

  // Geometry constraint: pages start their content at px-6 py-8 (24px/32px),
  // and on narrow viewports the heading hugs that edge. The 28px button must
  // end above y=32 so it never paints over the heading — 6px offsets keep it
  // clear. The folder page's path is taller, so it moves aside instead.
  return (
    <button
      type="button"
      onClick={toggleSidebar}
      aria-label={m.sidebar_open()}
      title={m.sidebar_open()}
      className={cn(
        KEYCAP_CLASS,
        "touch-target absolute top-[calc(env(safe-area-inset-top)+6px)] left-[calc(env(safe-area-inset-left)+6px)] z-20 flex size-7 items-center justify-center text-muted-foreground transition-[border-color,scale,color] hover:text-foreground",
      )}
    >
      <PanelLeft className="h-4 w-4" />
    </button>
  )
}
