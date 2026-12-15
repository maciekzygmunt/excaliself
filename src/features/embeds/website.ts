import { embeddableURLValidator, getEmbedLink } from "@excalidraw/element"
import { DEFAULT_HTML_SIZE, HTML_LINK } from "./model"

export function websiteUrl(input: string) {
  const value = input.trim()
  if (!value || /[\s\\]/.test(value)) return null
  try {
    const url = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`,
    )
    return url.protocol === "https:" && !url.username && !url.password
      ? url
      : null
  } catch {
    return null
  }
}

export function embedPolicy(extraOrigins: string[]) {
  const origins = new Set([
    "https://excaliself.com",
    "https://www.excaliself.com",
    ...extraOrigins,
  ])
  function provider(link: string) {
    // Only the input field auto-completes a missing scheme. A relative link
    // from a file or a collaborator must never load inside our own origin.
    const url = websiteUrl(link)
    if (!url || !/^https:\/\//i.test(link)) return null
    if (embeddableURLValidator(url.href, undefined)) return "native"
    return origins.has(url.origin) ? "website" : null
  }
  return {
    provider,
    validateEmbeddable: (link: string) =>
      link === HTML_LINK || !!provider(link),
  }
}

export function embedSize(url?: string) {
  if (!url) return DEFAULT_HTML_SIZE
  const provider = getEmbedLink(url)
  return provider?.type === "video"
    ? { width: provider.intrinsicSize.w, height: provider.intrinsicSize.h }
    : { width: 800, height: 540 }
}
