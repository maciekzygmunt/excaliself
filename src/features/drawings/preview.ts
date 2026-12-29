// A drawing's Gallery preview: its stored scene as an SVG, for an <img>.

import { promisify } from "node:util"
import { runInNewContext } from "node:vm"
import { gunzip, gzip } from "node:zlib"
import { and, eq } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings } from "@/db/schema"
import { fontFilesFor } from "@/features/mcp/export/fonts"
import { renderSvg } from "@/features/mcp/export/svg"
import { visibleTo } from "@/features/spaces/access"
import { cachedPreview, sharePreview } from "./preview-cache"
import { previewScene } from "./preview-scene"
import { parseSceneElements } from "./search"

const compress = promisify(gzip)
const decompress = promisify(gunzip)

// Excalidraw's own export padding.
const PADDING = 10

// Rendering blocks the server, and a small scene can ask for endless work
// (a huge hatched shape). A usual preview takes some 40 ms.
const RENDER_LIMIT_MS = 500

// Parsing has no time limit, and millions of tiny objects can use up the
// server's memory. 20,000 elements hold some 200,000 objects and lists, and
// are already far too slow to draw.
const MAX_PARTS = 500_000

function hasTooManyParts(data: string) {
  let parts = 0
  for (let i = 0; i < data.length && parts <= MAX_PARTS; i++)
    if (data[i] === "{" || data[i] === "[") parts++
  return parts > MAX_PARTS
}

// One of these makes the whole XML document, and so the image, unreadable.
const INVALID_XML_CHARS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are the point
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g

/**
 * The stored scene as an SVG, or null when there is nothing to draw. Throws
 * when it is too big or takes too long. Embedded images are left out, so a card never pulls
 * megabytes.
 */
export async function renderPreview(data: string): Promise<string | null> {
  if (hasTooManyParts(data)) throw new Error("The scene is too big to draw")
  const elements = parseSceneElements(data) ?? []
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
    { timeout: RENDER_LIMIT_MS },
  )
  return rendered?.svg.replace(INVALID_XML_CHARS, "") ?? null
}

async function drawPreview(data: string) {
  const svg = await renderPreview(data)
  // Sketchy paths are long and shrink to about a third.
  return svg ? new Uint8Array(await compress(svg)) : null
}

const noPreview = (status: 204 | 404, cacheControl = "no-store") =>
  new Response(null, { status, headers: { "cache-control": cacheControl } })

/**
 * Answers a preview request from `userId`, trashed drawings included. The
 * URL's `v` is the drawing's edit time: while it matches the stored one, the
 * browser may keep the image for good, since an edit makes a new URL.
 */
export async function previewResponse(
  db: Db,
  userId: string,
  id: string,
  request: Request,
): Promise<Response> {
  const visible = and(eq(drawings.id, id), visibleTo(drawings, userId))
  const headersFor = (updatedAt: Date) => {
    const version = String(updatedAt.getTime())
    return {
      "cache-control":
        new URL(request.url).searchParams.get("v") === version
          ? "private, max-age=31536000, immutable"
          : "private, no-cache",
      // Weak: the same for the gzipped and the plain body.
      etag: `W/"${version}"`,
      vary: "Cookie, Accept-Encoding",
    }
  }

  // Asked every time, cached or not: access can change at any moment.
  const [drawing] = await db
    .select({ updatedAt: drawings.updatedAt })
    .from(drawings)
    .where(visible)
  if (!drawing) return noPreview(404)
  let { updatedAt } = drawing
  const headers = headersFor(updatedAt)
  if (request.headers.get("if-none-match")?.includes(headers.etag.slice(2)))
    return new Response(null, { status: 304, headers })

  let preview = cachedPreview(id, updatedAt)
  if (!preview) {
    // Each request reads for itself, so one stuck read holds up nobody else.
    const [scene] = await db
      .select({ data: drawings.data, updatedAt: drawings.updatedAt })
      .from(drawings)
      .where(visible)
    if (!scene) return noPreview(404)
    updatedAt = scene.updatedAt
    preview = sharePreview(id, updatedAt, () => drawPreview(scene.data))
  }

  let svg: Awaited<typeof preview>
  try {
    svg = await preview
  } catch (error) {
    console.error(`[preview] drawing ${id} did not render`, error)
    // Kept a while, so a too heavy drawing doesn't cost its limit each visit.
    return noPreview(204, "private, max-age=3600")
  }
  if (!svg) return noPreview(204)

  const gzipped = /\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/i.test(
    request.headers.get("accept-encoding") ?? "",
  )
  return new Response(gzipped ? svg : new Uint8Array(await decompress(svg)), {
    headers: {
      ...headersFor(updatedAt),
      ...(gzipped && { "content-encoding": "gzip" }),
      "content-type": "image/svg+xml",
      "x-content-type-options": "nosniff",
      // For the SVG opened on its own: no scripts, nothing external.
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; font-src data:; sandbox",
    },
  })
}
