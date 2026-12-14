import { getEmbedLink } from "@excalidraw/element"
import { GlobeIcon } from "lucide-react"
import { type ReactNode, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { m } from "@/paraglide/messages"
import { WebsiteFrame } from "./EmbedFrame"
import { frameDocument } from "./html"
import { embedSize } from "./website"

type PreviewSource = { markup: string } | { site: URL; native: boolean }
type Size = { width: number; height: number }

// Keep the iframe's viewport at canvas size so responsive layouts and
// button positions match the drawing, even when the editor has less room.
function ScaledFrame({
  width,
  height,
  children,
}: Size & { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0)
  useLayoutEffect(() => {
    const node = host.current
    if (!node) return
    function updateScale(w: number, h: number) {
      setScale(Math.min(1, w / width, h / height))
    }
    updateScale(node.clientWidth, node.clientHeight)
    const resize = new ResizeObserver(([{ contentRect }]) =>
      updateScale(contentRect.width, contentRect.height),
    )
    resize.observe(node)
    return () => resize.disconnect()
  }, [width, height])
  return (
    <div
      ref={host}
      className="flex size-full items-center justify-center overflow-hidden"
    >
      <div
        className="shrink-0"
        style={{ width, height, transform: `scale(${scale})` }}
      >
        {children}
      </div>
    </div>
  )
}

export function EmbedPreview({
  source,
  original,
}: {
  source: PreviewSource | null
  original?: Size
}) {
  const [requested, setRequested] = useState<string>()
  // Never contact a website on paste or as the user types.
  const site = source && "site" in source ? source.site : null
  const loaded = site && site.href === requested
  const native =
    loaded && source && "native" in source && source.native
      ? getEmbedLink(site.href)
      : null
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-border bg-well">
      {source && "markup" in source ? (
        <ScaledFrame {...(original ?? embedSize())}>
          <iframe
            title={m.embed_preview()}
            className="size-full border-0 bg-white"
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={frameDocument(source.markup, false)}
          />
        </ScaledFrame>
      ) : loaded && native?.type !== "document" ? (
        <ScaledFrame {...(original ?? embedSize(site.href))}>
          <WebsiteFrame
            site={native ? new URL(native.link) : site}
            native={native?.sandbox}
          />
        </ScaledFrame>
      ) : (
        <div className="flex min-w-0 flex-col items-center gap-3 p-5 text-center text-sm text-muted-foreground">
          <GlobeIcon className="size-8 opacity-60" strokeWidth={1.5} />
          {site ? (
            <>
              <span className="max-w-full truncate text-foreground">
                {site.hostname}
              </span>
              {native?.type === "document" ? (
                m.embed_on_canvas()
              ) : (
                <Button size="sm" onClick={() => setRequested(site.href)}>
                  {m.embed_load_preview()}
                </Button>
              )}
            </>
          ) : (
            <span className="text-pretty">{m.embed_preview_empty()}</span>
          )}
        </div>
      )}
    </div>
  )
}
