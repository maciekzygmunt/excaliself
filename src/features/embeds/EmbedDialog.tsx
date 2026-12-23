import type { ExcalidrawEmbeddableElement } from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { CodeXmlIcon, GlobeIcon, XIcon } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { m } from "@/paraglide/messages"
import { ButtonDestinations } from "./ButtonDestinations"
import { EmbedPreview } from "./EmbedPreview"
import { linksBetween, prepareHtml, survivingLinks } from "./html"
import {
  type Content,
  HTML_LIMIT,
  HTML_LINK,
  htmlSource,
  readHtml,
  readLinks,
} from "./model"
import { destinations, TargetPicker } from "./TargetPicker"
import { type embedPolicy, websiteUrl } from "./website"

function example() {
  return `<style>
  body { background: #f1f0fa; padding: 8% }
  main { padding: 26px; background: white; border-radius: 20px }
  summary { font-weight: 650; color: #594bb8 }
  label { display: block; margin-top: 20px }
  input { accent-color: #594bb8 }
  label:has(:checked) { color: #74718a; text-decoration: line-through }
</style>
<main>
  <details open>
    <summary>${m.embed_example_title()}</summary>
    <label><input type="checkbox"> ${m.embed_example_one()}</label>
    <label><input type="checkbox"> ${m.embed_example_two()}</label>
  </details>
</main>`
}

export function EmbedDialog({
  api,
  original,
  policy,
  close,
  save,
}: {
  api: ExcalidrawImperativeAPI
  original?: ExcalidrawEmbeddableElement
  policy: ReturnType<typeof embedPolicy>
  close: () => void
  save: (content: Content) => boolean
}) {
  const address = useRef<HTMLInputElement>(null)
  const [inline, setInline] = useState(original?.link === HTML_LINK)
  const [url, setUrl] = useState(inline ? "" : (original?.link ?? ""))
  const [html, setHtml] = useState(() =>
    original && inline ? (readHtml(original) ?? "") : example(),
  )
  const [preview, setPreview] = useState(html)
  const [assigned, setAssigned] = useState(() => ({
    html,
    links: original ? readLinks(original) : [],
  }))
  const [picking, setPicking] = useState<{ key: string; label: string }>()
  const targets = useMemo(
    () => (inline ? destinations(api, original?.id) : []),
    [inline, api, original],
  )
  const prepared = useMemo(
    () =>
      inline && preview.length <= HTML_LIMIT ? prepareHtml(preview) : null,
    [inline, preview],
  )
  const assignedKeys = useMemo(
    () =>
      assigned.links.length > 0 ? prepareHtml(assigned.html).stableKeys : null,
    [assigned],
  )
  const links = useMemo(() => {
    if (!prepared) return []
    if (!assignedKeys || assigned.html === preview) return assigned.links
    return linksBetween(assignedKeys, prepared.stableKeys, assigned.links)
  }, [assigned, assignedKeys, prepared, preview])
  function assign(button: string, to: string) {
    const next = links.filter((l) => l.button !== button)
    if (to) next.push({ button, to })
    setAssigned({ html: preview, links: next })
  }
  const [stale, setStale] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setPreview(html), 220)
    return () => clearTimeout(timer)
  }, [html])
  const parsed = inline ? null : websiteUrl(url)
  const allowed = parsed && policy.provider(parsed.href)
  const valid = inline ? htmlSource.safeParse(html).success : !!allowed
  function submit() {
    if (!valid || stale) return
    const content = inline
      ? { html, links: survivingLinks(assigned.html, html, assigned.links) }
      : parsed && { url: parsed.href }
    if (content && !save(content)) setStale(true)
  }
  if (picking)
    return (
      <TargetPicker
        api={api}
        targets={targets}
        label={picking.label}
        finish={(id) => {
          if (id) assign(picking.key, id)
          setPicking(undefined)
        }}
      />
    )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        initialFocus={inline ? undefined : address}
        showCloseButton={false}
        className="grid h-[min(94dvh,720px)] w-[min(94vw,920px)] max-w-none grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-none md:h-[min(90dvh,600px)]"
      >
        <DialogHeader className="relative gap-3 border-b border-border px-4 py-3 text-left sm:min-h-16 sm:justify-center sm:px-5">
          <DialogTitle className="pr-8 sm:max-w-[30%] sm:pr-0">
            {original ? m.embed_edit() : m.embed_add()}
          </DialogTitle>
          <div className="grid grid-cols-2 rounded-lg bg-well p-1 shadow-well sm:absolute sm:left-1/2 sm:w-fit sm:-translate-x-1/2">
            <Button
              size="sm"
              className="h-9 border border-transparent transition-colors sm:h-8"
              aria-pressed={!inline}
              variant={inline ? "ghost" : "default"}
              onClick={() => setInline(false)}
            >
              <GlobeIcon />
              {m.embed_site()}
            </Button>
            <Button
              size="sm"
              className="h-9 border border-transparent transition-colors sm:h-8"
              aria-pressed={inline}
              variant={inline ? "default" : "ghost"}
              onClick={() => setInline(true)}
            >
              <CodeXmlIcon />
              HTML
            </Button>
          </div>
          <DialogClose
            aria-label={m.dialog_close()}
            className="absolute right-2 top-0.5 flex size-10 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground sm:top-1/2 sm:-translate-y-1/2"
          >
            <XIcon className="size-4" />
          </DialogClose>
        </DialogHeader>
        <div
          key={inline ? "html" : "website"}
          className="grid min-h-0 grid-cols-1 content-start gap-5 overflow-y-auto overscroll-contain p-4 sm:p-5 md:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]"
        >
          <div className="flex min-w-0 flex-col gap-3 md:-m-1 md:overflow-y-auto md:p-1">
            {inline ? (
              <label className="flex min-h-44 flex-1 flex-col gap-2 text-sm font-medium">
                {m.embed_source()}
                <textarea
                  className="min-h-0 flex-1 resize-none rounded-lg bg-well p-3 font-mono text-xs font-normal leading-relaxed shadow-well outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                  spellCheck={false}
                  value={html}
                  aria-invalid={html.length > HTML_LIMIT}
                  onChange={(e) => setHtml(e.target.value)}
                />
                {html.length > HTML_LIMIT && (
                  <span role="alert" className="text-sm text-destructive">
                    {m.embed_too_long({ limit: HTML_LIMIT })}
                  </span>
                )}
              </label>
            ) : (
              <label className="grid gap-2 text-sm font-medium">
                {m.embed_address()}
                <Input
                  ref={address}
                  type="url"
                  placeholder="https://excaliself.com"
                  autoComplete="off"
                  value={url}
                  aria-invalid={!!url.trim() && !allowed}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submit()
                  }}
                />
              </label>
            )}
            {!inline && url.trim() && !allowed && (
              <p role="alert" className="text-sm text-destructive">
                {parsed ? m.embed_blocked() : m.embed_invalid_url()}
              </p>
            )}
            <DialogDescription className="text-pretty">
              {inline ? m.embed_html_hint() : m.embed_site_hint()}
            </DialogDescription>
            {prepared && (
              <ButtonDestinations
                disabled={html !== preview}
                controls={prepared.buttons}
                links={links}
                targets={targets}
                assign={assign}
                pick={setPicking}
              />
            )}
          </div>
          <div className="flex h-[clamp(200px,36dvh,360px)] min-w-0 flex-col gap-2 md:h-auto">
            <div className="text-sm font-medium">{m.embed_preview()}</div>
            <EmbedPreview
              key={allowed ? parsed?.href : undefined}
              original={original}
              source={
                prepared ??
                (parsed && allowed
                  ? { site: parsed, native: allowed === "native" }
                  : null)
              }
            />
          </div>
        </div>
        <DialogFooter className="flex-row items-center justify-end border-t border-border px-4 py-3 sm:px-5">
          {stale && (
            <span role="alert" className="mr-auto text-sm text-destructive">
              {m.embed_stale()}
            </span>
          )}
          <Button variant="ghost" onClick={close}>
            {m.dialog_cancel()}
          </Button>
          <Button variant="primary" disabled={!valid || stale} onClick={submit}>
            {original ? m.embed_save() : m.embed_insert()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
