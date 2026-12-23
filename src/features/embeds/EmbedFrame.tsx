import type {
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types"
import { memo, useEffect, useMemo, useRef } from "react"
import { toast } from "sonner"
import { m } from "@/paraglide/messages"
import { frameDocument, prepareHtml } from "./html"
import { HTML_LINK, readEmbed, readHtml } from "./model"
import { followButton } from "./scene"
import type { embedPolicy } from "./website"

const HtmlFrame = memo(function HtmlFrame({
  html,
  api,
  sourceId,
  active,
}: {
  html: string
  api?: ExcalidrawImperativeAPI
  sourceId?: string
  active?: boolean
}) {
  const iframe = useRef<HTMLIFrameElement>(null)
  const { markup, buttons, title } = useMemo(() => prepareHtml(html), [html])
  const interactive = !!api && !!sourceId
  const src = useMemo(
    () => frameDocument(markup, interactive),
    [markup, interactive],
  )
  useEffect(() => {
    if (!api || !sourceId) return
    const receive = (event: MessageEvent) => {
      if (
        !iframe.current ||
        event.source !== iframe.current.contentWindow ||
        event.origin !== "null" ||
        event.data?.type !== "embed-button" ||
        !Number.isInteger(event.data.index)
      )
        return
      const control = buttons[event.data.index]
      if (
        control &&
        followButton(api, sourceId, control.key, html) === "missing"
      )
        toast.error(m.embed_missing())
    }
    window.addEventListener("message", receive)
    return () => window.removeEventListener("message", receive)
  }, [api, sourceId, buttons, html])
  return (
    <iframe
      className="excalidraw__embeddable size-full border-0 bg-white"
      key={interactive ? "linked" : "passive"}
      ref={iframe}
      data-active-embed={active || undefined}
      sandbox={interactive ? "allow-scripts" : ""}
      referrerPolicy="no-referrer"
      title={title || m.embed_source()}
      srcDoc={src}
    />
  )
})

type Render = NonNullable<ExcalidrawProps["renderEmbeddable"]>
// Proposal previews never load a website or navigate the drawing.
export const previewEmbedProps = {
  validateEmbeddable: (link) => link === HTML_LINK,
  onLinkOpen: (_, event) => event.preventDefault(),
  renderEmbeddable: (element) => {
    const html = readHtml(element)
    return html ? (
      <HtmlFrame html={html} />
    ) : (
      <div role="status">{m.embed_invalid()}</div>
    )
  },
} satisfies ExcalidrawProps

// The canvas asks for each embed on every render, 60 times a second while it
// pans. Edits replace `customData`, so it keys what was read from it.
const embeds = new WeakMap<object, ReturnType<typeof readEmbed>>()
function cachedEmbed(element: Parameters<Render>[0]) {
  // An imported scene can hold any JSON here.
  const customData: unknown = element.customData
  if (typeof customData !== "object" || !customData) return null
  let embed = embeds.get(customData)
  if (embed === undefined) {
    embed = readEmbed(element)
    embeds.set(customData, embed)
  }
  return embed
}

export function embedRenderer(
  policy: ReturnType<typeof embedPolicy>,
  api: ExcalidrawImperativeAPI | null,
): Render {
  return (element, { activeEmbeddable }) => {
    const active =
      activeEmbeddable?.element === element &&
      activeEmbeddable.state === "active"
    const link = element.link ?? ""
    if (link === HTML_LINK) {
      const embed = cachedEmbed(element)
      if (!embed) return <div role="status">{m.embed_invalid()}</div>
      return (
        <HtmlFrame
          active={active}
          html={embed.html}
          api={embed.links.length ? (api ?? undefined) : undefined}
          sourceId={element.id}
        />
      )
    }
    // The editor caches validation by element id, including across Room
    // updates. Check the current URL again before giving it to a frame.
    switch (policy.provider(link)) {
      case "native":
        return null
      case "website":
        return <WebsiteFrame site={new URL(link)} active={active} />
      default:
        return <div role="status">{m.embed_blocked()}</div>
    }
  }
}

// A separate document scopes frame-src to this website, including redirects,
// without restricting Excalidraw's built-in providers or other canvas embeds.
function websiteDocument(site: URL) {
  const href = site.href.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="frame-src ${site.origin}"><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style><iframe referrerpolicy="no-referrer" src="${href}"></iframe>`
}

export function WebsiteFrame({
  site,
  active,
  native,
}: {
  site: URL
  active?: boolean
  native?: { allowSameOrigin?: boolean }
}) {
  const sameOrigin =
    native?.allowSameOrigin && site.origin !== window.location.origin
  return (
    <iframe
      className="excalidraw__embeddable size-full border-0 bg-white"
      referrerPolicy="no-referrer"
      data-active-embed={active || undefined}
      sandbox={sameOrigin ? "allow-scripts allow-same-origin" : "allow-scripts"}
      title={site.hostname}
      src={native ? site.href : undefined}
      srcDoc={native ? undefined : websiteDocument(site)}
    />
  )
}
