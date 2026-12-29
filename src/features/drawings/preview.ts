// A drawing's Gallery preview: its stored scene as an SVG, for an <img>.

import { promisify } from "node:util"
import { gunzip } from "node:zlib"
import { and, eq } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings } from "@/db/schema"
import { visibleTo } from "@/features/spaces/access"
import { FAILED_SECONDS, sharedPreview } from "./preview-cache"

const decompress = promisify(gunzip)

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
  const findVisible = () =>
    db
      .select({ updatedAt: drawings.updatedAt })
      .from(drawings)
      .where(and(eq(drawings.id, id), visibleTo(drawings, userId)))
  // Every time, cached or not: access can change at any moment.
  const [drawing] = await findVisible()
  if (!drawing) return noPreview(404)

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
  const headers = headersFor(drawing.updatedAt)
  if (request.headers.get("if-none-match")?.includes(headers.etag.slice(2)))
    return new Response(null, { status: 304, headers })

  const version = drawing.updatedAt.getTime()
  const preview = await sharedPreview(db, userId, id, version)
  if (!preview) return noPreview(404)
  const { svg, updatedAt } = preview
  // Edited while this waited in the queue. The member may have lost access
  // before that edit.
  if (updatedAt.getTime() !== version && (await findVisible()).length === 0)
    return noPreview(404)
  // Kept a while, so a too heavy drawing doesn't cost its limit each visit.
  if (svg === "failed")
    return noPreview(204, `private, max-age=${FAILED_SECONDS}`)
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
