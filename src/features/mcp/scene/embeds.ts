import { z } from "zod"
import type { SceneElement } from "@/features/collab/protocol"
import { prepareHtml, survivingLinks } from "@/features/embeds/html"
import {
  DEFAULT_HTML_SIZE,
  type EmbedLink,
  embedFields,
  embedLinks,
  htmlSource,
  readHtml,
  readLinks,
} from "@/features/embeds/model"
import { baseElement, DEFAULT_STYLE, newId } from "./elements"
import { type Box, union } from "./layout"
import { coordinate, ref, SceneInputError, size } from "./skeleton"

export const MAX_EMBED_EDITS = 10
export const embedPlacement = z.object({
  id: ref
    .optional()
    .describe("Local screen id for links within this call, e.g. checkout."),
  html: htmlSource.describe(
    "One HTML screen. Use a heading for its title and unique button ids. Inline CSS is supported. Scripts and remote resources are blocked.",
  ),
  links: embedLinks
    .optional()
    .describe(
      "Map each control's HTML id (button) to a destination screen id (to).",
    ),
  x: coordinate
    .optional()
    .describe("Left edge. Omit x and y to lay screens out left to right."),
  y: coordinate.optional().describe("Top edge."),
  width: size.default(DEFAULT_HTML_SIZE.width),
  height: size.default(DEFAULT_HTML_SIZE.height),
})
export type EmbedPlacement = z.infer<typeof embedPlacement>

export const embedPlacements = z
  .array(embedPlacement)
  .max(MAX_EMBED_EDITS)
  .default([])
  .describe(
    "Clickable prototypes and user flows. Supply one HTML embed per screen in reading order. Link them with buttons, including back links.",
  )

export const flowGuide = `For a clickable prototype or user flow, pass "embeds" with one HTML screen per step. Omit x and y for a row in input order. Give screens local ids and buttons unique HTML ids. For example, set "embeds" to [{"id":"home","html":"<h1>Home</h1><button id='next'>Next</button>","links":[{"button":"next","to":"cart"}]},{"id":"cart","html":"<h1>Cart</h1><button id='back'>Back</button>","links":[{"button":"back","to":"home"}]}]. Use CSS and native controls. User scripts, remote resources, external navigation and form submission are blocked. Up to ${MAX_EMBED_EDITS} screens per call.`

export type ResolvedEmbed = EmbedPlacement & { id: string }

// Resolve ids before layout so a single call can include
// forward references and cycles. Only real element ids enter the drawing.
export function planEmbeds(
  placements: EmbedPlacement[],
  live: ReadonlyMap<string, SceneElement> = new Map(),
  removed: ReadonlySet<string> = new Set(),
) {
  const ids = placements.map(() => newId())
  const aliases = new Map<string, string>()
  placements.forEach(({ id, x, y }, index) => {
    if ((x === undefined) !== (y === undefined))
      throw new SceneInputError(
        `embeds[${index}]: give both x and y, or neither.`,
      )
    if (!id) return
    if (live.has(id) || aliases.has(id))
      throw new SceneInputError(`Duplicate embed id "${id}".`)
    aliases.set(id, ids[index])
  })
  function resolveLinks(source: string, html: string, links: EmbedLink[]) {
    if (!links.length) return []
    const keys = new Set(prepareHtml(html).buttons.map((b) => b.key))
    return links.map(({ button, to }) => {
      if (!keys.delete(button))
        throw new SceneInputError(
          `Unknown or repeated embed button "${button}".`,
        )
      const alias = aliases.get(to)
      if ((alias ?? to) === source)
        throw new SceneInputError("An embed cannot link to itself.")
      if (alias) return { button, to: alias }
      const target = live.get(to)
      if (!target || removed.has(to) || !readHtml(target))
        throw new SceneInputError(`No HTML embed destination "${to}".`)
      return { button, to }
    })
  }
  const added = placements.map((screen, index) => ({
    ...screen,
    id: ids[index],
    links: resolveLinks(ids[index], screen.html, screen.links ?? []),
  }))
  function setContent(
    element: SceneElement,
    html: string,
    links?: EmbedLink[],
  ) {
    // When updating markup alone, retain existing links for surviving controls.
    const resolved = links
      ? resolveLinks(element.id, html, links)
      : survivingLinks(readHtml(element) ?? "", html, readLinks(element))
    element.customData = embedFields(
      { html, links: resolved },
      element.customData,
    ).customData
  }
  return { added, setContent, aliases }
}

// Reserve hand-placed screens first, then line up the rest beside existing
// content. The graph layout will use the remaining space to their right.
export function placeEmbeds(screens: ResolvedEmbed[], bounds: Box | null) {
  function reserve(box: Box) {
    bounds = bounds ? union(bounds, box) : box
  }
  for (const { x, y, width, height } of screens) {
    if (x !== undefined && y !== undefined) reserve({ x, y, width, height })
  }
  const elements = screens.map(({ id, x, y, width, height, html, links }) => {
    const box = {
      x: x ?? (bounds ? bounds.x + bounds.width + 80 : 0),
      y: y ?? bounds?.y ?? 0,
      width,
      height,
    }
    if (x === undefined) reserve(box)
    return {
      ...baseElement(
        id,
        "embeddable",
        box,
        { ...DEFAULT_STYLE, strokeColor: "transparent" },
        { roundness: null, boundElements: [] },
      ),
      ...embedFields({ html, links }),
    }
  })
  return { elements, bounds }
}
