import {
  CaptureUpdateAction,
  MainMenu,
  useEditorInterface,
  useExcalidrawAPI,
  useExcalidrawStateValue,
} from "@excalidraw/excalidraw"
import { BookOpen, PenLine } from "lucide-react"
import type { ReactNode } from "react"
import { m } from "@/paraglide/messages"

/** Excalidraw's own rule for its phone layout. */
const useIsPhoneLayout = () => useEditorInterface().formFactor === "phone"

/** For menu items that have another place in the phone layout. */
export function LayoutOnly({
  phone,
  children,
}: {
  phone: boolean
  children: ReactNode
}) {
  return useIsPhoneLayout() === phone ? children : null
}

/** Excalidraw's Library and pen mode buttons, which the phone bar replaces. */
export function PhoneMenuItems() {
  const api = useExcalidrawAPI()
  const state = useExcalidrawStateValue([
    "viewModeEnabled",
    "penDetected",
    "penMode",
  ])
  if (!useIsPhoneLayout() || !api || !state || state.viewModeEnabled)
    return null
  const { penDetected, penMode } = state
  return (
    <>
      <MainMenu.Item
        icon={<BookOpen className="h-4 w-4" />}
        onSelect={() => api.toggleSidebar({ name: "default", tab: "library" })}
      >
        {m.drawing_menu_library()}
      </MainMenu.Item>
      {penDetected && (
        <MainMenu.Item
          icon={<PenLine className="h-4 w-4" />}
          onSelect={() =>
            api.updateScene({
              appState: { penMode: !penMode },
              captureUpdate: CaptureUpdateAction.NEVER,
            })
          }
        >
          {penMode
            ? m.drawing_menu_pen_mode_off()
            : m.drawing_menu_pen_mode_on()}
        </MainMenu.Item>
      )}
    </>
  )
}
