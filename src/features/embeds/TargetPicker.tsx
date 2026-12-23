import { Dialog } from "@base-ui/react/dialog"
import { CaptureUpdateAction } from "@excalidraw/excalidraw"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useLayoutEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { m } from "@/paraglide/messages"
import { embedTitle, uniqueNames } from "./html"

export function destinations(api: ExcalidrawImperativeAPI, except?: string) {
  const uniqueName = uniqueNames()
  return api.getSceneElements().flatMap((element) => {
    const title = element.id !== except && embedTitle(element, "HTML")
    return title ? [{ element, name: uniqueName(title) }] : []
  })
}

type View = Record<
  "scale" | "scrollX" | "scrollY" | "offsetLeft" | "offsetTop",
  number
>

function readView(api: ExcalidrawImperativeAPI): View {
  const { zoom, scrollX, scrollY, offsetLeft, offsetTop } = api.getAppState()
  return { scale: zoom.value, scrollX, scrollY, offsetLeft, offsetTop }
}

// Keep the draft in the editor while temporarily framing the available
// destinations. The dialog intercepts clicks even on an already active iframe.
export function TargetPicker({
  api,
  targets,
  label,
  finish,
}: {
  api: ExcalidrawImperativeAPI
  targets: ReturnType<typeof destinations>
  label: string
  finish: (id?: string) => void
}) {
  const [view, setView] = useState(() => readView(api))
  useLayoutEffect(() => {
    const { zoom, scrollX, scrollY } = api.getAppState()
    let frame = 0
    const unsubscribe = api.onChange(() => {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        const next = readView(api)
        setView((current) =>
          Object.entries(next).every(
            ([key, value]) => current[key as keyof View] === value,
          )
            ? current
            : next,
        )
      })
    })
    api.setViewport({
      target: targets.map((t) => t.element),
      fit: "scale-down",
      offsets: { top: 130, bottom: 90, left: 36, right: 36 },
    })
    return () => {
      unsubscribe()
      cancelAnimationFrame(frame)
      api.updateScene({
        appState: { zoom, scrollX, scrollY },
        captureUpdate: CaptureUpdateAction.NEVER,
      })
    }
  }, [api, targets])
  const { scale } = view
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) finish()
      }}
    >
      <Dialog.Portal>
        <Dialog.Popup className="fixed inset-0 z-50 overflow-hidden bg-black/10 outline-none">
          <div className="absolute top-4 left-1/2 z-10 flex max-w-[95vw] -translate-x-1/2 items-center gap-3 rounded-xl border border-border bg-panel p-2 pl-4 shadow-panel">
            <Dialog.Title className="truncate text-sm font-medium">
              {m.embed_pick_for({ button: label })}
            </Dialog.Title>
            <Button size="sm" onClick={() => finish()}>
              {m.dialog_cancel()}
            </Button>
          </div>
          {targets.map(({ element, name }) => (
            <button
              type="button"
              className="absolute cursor-pointer rounded-sm outline-2 outline-[#7566d4] outline-offset-2 hover:bg-[#7566d4]/10 hover:outline-4 focus-visible:outline-4"
              key={element.id}
              title={name}
              aria-label={name}
              style={{
                left: view.offsetLeft + (element.x + view.scrollX) * scale,
                top: view.offsetTop + (element.y + view.scrollY) * scale,
                width: element.width * scale,
                height: element.height * scale,
                transform: `rotate(${element.angle}rad)`,
              }}
              onClick={() => finish(element.id)}
            />
          ))}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
