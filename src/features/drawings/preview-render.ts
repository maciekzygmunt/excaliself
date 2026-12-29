import { renderSvg } from "@/features/mcp/export/svg"
import { previewScene } from "./preview-scene"
import { parseSceneElements } from "./search"

// Excalidraw's own export padding.
const PADDING = 10

// One of these makes the whole XML document, and so the image, unreadable.
const INVALID_XML_CHARS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are the point
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g

/**
 * The stored scene as an SVG, or null when there is nothing to draw. Embedded
 * images are left out, so a card never pulls megabytes. A small scene can ask
 * for endless work (a huge hatched shape), so the server only runs this in
 * its worker thread, see preview-worker.ts.
 */
export async function renderPreview(data: string): Promise<string | null> {
  const elements = parseSceneElements(data) ?? []
  const rendered = await renderSvg(previewScene(elements), new Map(), {
    darkMode: false,
    background: false,
    backgroundColor: "#ffffff",
    padding: PADDING,
    scale: 1,
    target: "svg",
  })
  return rendered?.svg.replace(INVALID_XML_CHARS, "") ?? null
}
