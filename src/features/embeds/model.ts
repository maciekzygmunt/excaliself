import { z } from "zod"

// Excalidraw validates embeddables by link before calling renderEmbeddable.
// A fragment identifies inline content without putting any source in a URL.
export const HTML_LINK = "#HTML"
export const DEFAULT_HTML_SIZE = { width: 440, height: 480 }
export const HTML_LIMIT = 64_000
export const htmlSource = z
  .string()
  .max(HTML_LIMIT)
  .refine((value) => !!value.trim())
export function readHtml(element: Record<string, unknown>) {
  const data = element.customData
  if (
    element.type !== "embeddable" ||
    element.link !== HTML_LINK ||
    !data ||
    typeof data !== "object" ||
    !("embedHtml" in data)
  )
    return null
  return htmlSource.safeParse(data.embedHtml).data ?? null
}

export const LINK_LIMIT = 100
export const embedLinks = z
  .array(
    z.object({
      button: z.string().min(1).max(160),
      to: z.string().min(1).max(128),
    }),
  )
  .max(LINK_LIMIT)
export type EmbedLink = z.infer<typeof embedLinks>[number]

export function readEmbed(element: Record<string, unknown>) {
  const html = readHtml(element)
  if (!html) return null
  const data = element.customData
  const links =
    data && typeof data === "object" && "embedLinks" in data
      ? (embedLinks.safeParse(data.embedLinks).data ?? [])
      : []
  return { html, links }
}

export function readLinks(element: Record<string, unknown>): EmbedLink[] {
  return readEmbed(element)?.links ?? []
}

export type Content = { html: string; links?: EmbedLink[] } | { url: string }

// Canvas edits and proposals write the same fields. Other integrations may
// also own keys in customData, including when switching to a website.
export function embedFields(content: Content, existing?: unknown) {
  const customData: Record<string, unknown> =
    existing && typeof existing === "object" ? { ...existing } : {}
  delete customData.embedHtml
  delete customData.embedLinks
  if ("url" in content) return { link: content.url, customData }
  customData.embedHtml = content.html
  if (content.links?.length) customData.embedLinks = content.links
  return { link: HTML_LINK, customData }
}

// A destination can move while a dialog or proposal is open. Only a
// new link to a missing screen should block saving the rest of the edit.
export function missingDestination(
  links: EmbedLink[],
  previous: Record<string, unknown> | undefined,
  lookup: (id: string) => Record<string, unknown> | undefined,
) {
  if (!links.length) return false
  const old = previous ? readLinks(previous) : []
  return links.some(({ button, to }) => {
    if (old.some((l) => l.button === button && l.to === to)) return false
    const target = lookup(to)
    return (
      !target ||
      target.isDeleted === true ||
      to === previous?.id ||
      !readHtml(target)
    )
  })
}

// Excalidraw remaps its own bindings on copy, but doesn't know about ours.
export function copyEmbedLinks<T extends Record<string, unknown>>(
  element: T,
  destination: (id: string) => string | undefined,
) {
  const embed = readEmbed(element)
  if (!embed?.links.length) return element
  const remapped = embed.links.flatMap(({ button, to }) => {
    const id = destination(to)
    return id ? [{ button, to: id }] : []
  })
  return {
    ...element,
    ...embedFields({ html: embed.html, links: remapped }, element.customData),
  }
}
