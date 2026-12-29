// One stored image, read together with the check that admits its reader, so a
// canvas opening on many images costs few queries each.

import { and, eq, exists, isNull, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawingFiles, drawings, shares } from "@/db/schema"
import {
  admitsGuests,
  resolveShareAccess,
  type ShareViewer,
} from "@/features/shares/access"
import {
  teamMembership,
  visibleLiveTo,
  visibleTo,
} from "@/features/spaces/access"
import { auth } from "@/lib/auth"

export type ImageRead =
  /** Every refusal reason, so nothing tells whether the drawing exists. */
  | { status: "refused" }
  | { status: "missing" }
  | {
      status: "ok"
      mimeType: string
      created: number
      /** Null when only its presence was asked for. */
      bytes: Buffer | null
      /** The session decided it, not the URL alone. */
      cookieGated: boolean
    }

/** Without bytes for a revalidation, which needs only the row. */
const imageColumns = (withBytes: boolean) => ({
  mimeType: drawingFiles.mimeType,
  createdAt: drawingFiles.createdAt,
  bytes: withBytes ? drawingFiles.bytes : sql<null>`null`,
})

/** All null: a left join found no such image in the drawing. */
type ImageRow = {
  mimeType: string | null
  createdAt: Date | null
  bytes: Buffer | null
}

function toImageRead(
  row: ImageRow | undefined,
  cookieGated: boolean,
): ImageRead {
  if (!row?.mimeType) return { status: "missing" }
  const { mimeType, bytes, createdAt } = row
  const created = createdAt?.getTime() ?? 0
  return { status: "ok", mimeType, created, bytes, cookieGated }
}

/**
 * For a signed-in member who can see the drawing: any space, Private and the
 * trash included, as the drawing itself loads for them.
 */
export async function readDrawingImage(
  db: Db,
  { id, fileId }: { id: string; fileId: string },
  headers: Headers,
  withBytes: boolean,
): Promise<ImageRead> {
  const session = await auth.api.getSession({ headers })
  if (!session) return { status: "refused" }
  const [row] = await db
    .select(imageColumns(withBytes))
    .from(drawings)
    .leftJoin(
      drawingFiles,
      and(
        eq(drawingFiles.drawingId, drawings.id),
        eq(drawingFiles.fileId, fileId),
      ),
    )
    .where(and(eq(drawings.id, id), visibleTo(drawings, session.user.id)))
  return row ? toImageRead(row, true) : { status: "refused" }
}

/** For whoever the Share link admits. A guest link needs no session. */
export async function readSharedImage(
  db: Db,
  { token, fileId }: { token: string; fileId: string },
  headers: Headers,
  withBytes: boolean,
): Promise<ImageRead> {
  if (!token) return { status: "refused" }
  const liveLink = and(eq(shares.token, token), isNull(drawings.deletedAt))
  const image = and(
    eq(drawingFiles.drawingId, drawings.id),
    eq(drawingFiles.fileId, fileId),
  )
  const [share] = await db
    .select({
      audience: shares.audience,
      drawing: { id: drawings.id, deletedAt: drawings.deletedAt },
      ...imageColumns(withBytes),
    })
    .from(shares)
    .innerJoin(drawings, eq(shares.drawingId, drawings.id))
    // A members link's bytes wait for the session check below.
    .leftJoin(drawingFiles, and(image, eq(shares.audience, "anyone")))
    .where(liveLink)
  if (!share) return { status: "refused" }
  if (admitsGuests(share.audience)) return toImageRead(share, false)

  const session = await auth.api.getSession({ headers })
  if (!session) return { status: "refused" }

  // The query rechecks the same live members link. Let the share policy
  // decide for each viewer, and SQL identify the viewer at read time.
  const userId = session.user.id
  const admits = (viewer: ShareViewer) =>
    resolveShareAccess({ share, viewer }) === "ok" ? sql`true` : sql`false`
  const admitted = sql`case
    when ${visibleLiveTo(drawings, userId)} then ${admits("direct")}
    when ${exists(teamMembership(db, userId))} then ${admits("team")}
    else ${admits("other")} end`
  const [row] = await db
    .select(imageColumns(withBytes))
    .from(shares)
    .innerJoin(drawings, eq(shares.drawingId, drawings.id))
    .leftJoin(drawingFiles, image)
    .where(
      and(
        liveLink,
        eq(drawings.id, share.drawing.id),
        eq(shares.audience, "members"),
        admitted,
      ),
    )
  return row ? toImageRead(row, true) : { status: "refused" }
}
