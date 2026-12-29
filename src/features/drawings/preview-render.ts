import { promisify } from "node:util"
import { runInNewContext } from "node:vm"
import { gzip } from "node:zlib"
import { fontFilesFor } from "@/features/mcp/export/fonts"
import { renderSvg } from "@/features/mcp/export/svg"
import { previewScene } from "./preview-scene"
import { parseSceneElements } from "./search"

const compress = promisify(gzip)

// Excalidraw's own export padding.
const PADDING = 10

// A small scene can ask for endless work (a huge hatched shape). A usual
// preview takes some 40 ms.
const RENDER_LIMIT_MS = 500

/** Twice as long: on one core, the worker shares it with the main thread. */
export const WORKER_RENDER_LIMIT_MS = 2 * RENDER_LIMIT_MS

// More than this takes a fast server most of the limit, and then a slow
// computer up to a second to paint.
const MAX_ELEMENTS = 4000

// One of these makes the whole XML document, and so the image, unreadable.
const INVALID_XML_CHARS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are the point
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g

/**
 * The stored scene as an SVG, or null when there is nothing to draw. Throws
 * when it is too heavy. Embedded images are left out, so a card never pulls
 * megabytes.
 */
export async function renderPreview(
  data: string,
  limitMs = RENDER_LIMIT_MS,
): Promise<string | null> {
  const elements = parseSceneElements(data) ?? []
  if (elements.filter(({ isDeleted }) => !isDeleted).length > MAX_ELEMENTS)
    throw new Error(`More than ${MAX_ELEMENTS} elements`)
  const render = () =>
    renderSvg(previewScene(elements), new Map(), {
      darkMode: false,
      background: false,
      backgroundColor: "#ffffff",
      padding: PADDING,
      scale: 1,
      target: "svg",
    })
  // Builds the fonts' index, which every export shares, on the first call.
  // Stopped halfway, it would lack fonts until the server restarts.
  fontFilesFor(new Map([[5, " "]]), "svg")
  // Only `vm` can stop running code. The limit covers all the drawing: the
  // renderer first awaits when it reads the fonts, after that.
  const rendered: Awaited<ReturnType<typeof render>> = await runInNewContext(
    "render()",
    { render },
    { timeout: limitMs },
  )
  return rendered?.svg.replace(INVALID_XML_CHARS, "") ?? null
}

/** {@link renderPreview} gzipped: sketchy paths shrink to about a third. */
export async function drawPreview(data: string, limitMs?: number) {
  const svg = await renderPreview(data, limitMs)
  return svg === null ? null : new Uint8Array(await compress(svg))
}
