// Share-link persistence, kept out of server.ts so tests can use a fake db.

import { randomBytes, randomUUID } from "node:crypto"
import { and, eq, exists, inArray, isNull, sql } from "drizzle-orm"
import type { Db } from "@/db"
import {
  drawingFiles,
  drawings,
  type Space,
  shareRedirects,
  shares,
  TEAM_SPACE,
} from "@/db/schema"
import { endLinkRoom, type RoomRegistry } from "@/features/collab/room-session"
import { referencedFileIds } from "@/features/drawings/scene-write"
import {
  canSee,
  editableBy,
  isSharedSpace,
  type SpaceMember,
  teamMembership,
} from "@/features/spaces/access"
import {
  resolveShareAccess,
  type ShareAudience,
  type SharePermission,
  type ShareViewer,
} from "./access"

/** 256-bit hex token. */
export function mintShareToken() {
  return randomBytes(32).toString("hex")
}

// Throws the same "not found" as a missing id, so private drawings can't be
// probed. Inside a transaction, the share lock makes a concurrent move to a
// shared space wait for this write, or makes this read see the moved row.
async function requireEditableLiveDrawing(
  db: Db,
  userId: string,
  drawingId: string,
) {
  const [drawing] = await db
    .select({ space: drawings.space })
    .from(drawings)
    .where(
      and(
        eq(drawings.id, drawingId),
        editableBy(drawings, userId),
        isNull(drawings.deletedAt),
      ),
    )
    .for("share")
  if (!drawing) throw new Error("Drawing not found")
  return drawing
}

// A shared drawing's members already open it, so it takes only guest links.
function requireAudienceFits(space: Space, audience: ShareAudience) {
  if (isSharedSpace(space) && audience === "members")
    throw new Error("Shared drawings take only guest links")
}

const shareColumns = {
  token: shares.token,
  audience: shares.audience,
  permission: shares.permission,
  createdAt: shares.createdAt,
}

/**
 * The live link for a drawing the caller can change, or null when unshared.
 * View-only members get null: an edit link would let them past their permission.
 */
export async function getShareLink(db: Db, userId: string, drawingId: string) {
  const [share] = await db
    .select(shareColumns)
    .from(shares)
    .innerJoin(drawings, eq(shares.drawingId, drawings.id))
    .where(and(eq(shares.drawingId, drawingId), editableBy(drawings, userId)))
  return share ?? null
}

export async function createShareLink(
  db: Db,
  userId: string,
  drawingId: string,
  audience: ShareAudience,
  permission: SharePermission,
) {
  // One transaction with the space check, so a move to a shared space can't
  // slip in between and leave a shared drawing with a members link.
  const created = await db.transaction(async (tx) => {
    const { space } = await requireEditableLiveDrawing(tx, userId, drawingId)
    requireAudienceFits(space, audience)
    const [row] = await tx
      .insert(shares)
      .values({
        id: randomUUID(),
        token: mintShareToken(),
        drawingId,
        audience,
        permission,
        createdAt: new Date(),
      })
      .onConflictDoNothing({ target: shares.drawingId })
      .returning(shareColumns)
    return row
  })
  // Return an existing link unchanged: only setShareLinkAudience evicts guests.
  return created ?? getShareLink(db, userId, drawingId)
}

export async function stopSharingDrawing(
  db: Db,
  userId: string,
  drawingId: string,
  registry: RoomRegistry,
) {
  await requireEditableLiveDrawing(db, userId, drawingId)
  // Block solo saves before removing the link. A socket admitted just before
  // deletion can still be joining until endLinkRoom advances the access epoch.
  const stops = registry.stoppingLinks
  stops.set(drawingId, (stops.get(drawingId) ?? 0) + 1)
  try {
    await db.delete(shares).where(eq(shares.drawingId, drawingId))
    await endLinkRoom(registry, drawingId)
  } finally {
    const remaining = (stops.get(drawingId) ?? 1) - 1
    if (remaining) stops.set(drawingId, remaining)
    else stops.delete(drawingId)
  }
}

export async function regenerateShareLink(
  db: Db,
  userId: string,
  drawingId: string,
) {
  await requireEditableLiveDrawing(db, userId, drawingId)
  const updated = await db
    .update(shares)
    .set({ token: mintShareToken() })
    .where(eq(shares.drawingId, drawingId))
    .returning(shareColumns)
  if (updated.length === 0) throw new Error("Share not found")
  return updated[0]
}

export async function setShareLinkAudience(
  db: Db,
  userId: string,
  drawingId: string,
  audience: ShareAudience,
) {
  const updated = await db.transaction(async (tx) => {
    const { space } = await requireEditableLiveDrawing(tx, userId, drawingId)
    requireAudienceFits(space, audience)
    return tx
      .update(shares)
      .set({ audience })
      .where(eq(shares.drawingId, drawingId))
      .returning(shareColumns)
  })
  if (updated.length === 0) throw new Error("Share not found")
  return updated[0]
}

export async function setShareLinkPermission(
  db: Db,
  userId: string,
  drawingId: string,
  permission: SharePermission,
) {
  await requireEditableLiveDrawing(db, userId, drawingId)
  const updated = await db
    .update(shares)
    .set({ permission })
    .where(eq(shares.drawingId, drawingId))
    .returning(shareColumns)
  if (updated.length === 0) throw new Error("Share not found")
  return updated[0]
}

/**
 * Read a live public scene in the same snapshot as its link. Members-only
 * scenes stay in the database until resolveShareAccess admits the visitor.
 */
export async function resolveShareByToken(db: Db, token: string) {
  const [row] = await db
    .select({
      audience: shares.audience,
      permission: shares.permission,
      drawing: {
        id: drawings.id,
        name: drawings.name,
        deletedAt: drawings.deletedAt,
        data: sql<string | null>`case
          when ${shares.audience} = 'anyone' and ${drawings.deletedAt} is null
          then ${drawings.data} else null end`,
      },
    })
    .from(shares)
    .innerJoin(drawings, eq(shares.drawingId, drawings.id))
    .where(eq(shares.token, token))
  return row ?? null
}

/** Lean lookup for the ws upgrade (runs on every reconnect): no scene JSON. */
export async function resolveShareForRoom(db: Db, token: string) {
  const [row] = await db
    .select({
      audience: shares.audience,
      permission: shares.permission,
      drawing: {
        id: drawings.id,
        space: drawings.space,
        createdBy: drawings.createdBy,
        deletedAt: drawings.deletedAt,
      },
    })
    .from(shares)
    .innerJoin(drawings, eq(shares.drawingId, drawings.id))
    .where(eq(shares.token, token))
  return row ?? null
}

export type ShareResolution =
  | { status: "dead" }
  /** A members link a move to a shared space dropped; Team members get this arm. */
  | { status: "moved"; drawingId: string }
  | { status: "signin"; drawingName: string }
  | {
      status: "ok"
      audience: ShareAudience
      permission: SharePermission
      drawing: { id: string; name: string; data: string }
      /** The canvas fetches their bytes once it is up. */
      storedFileIds: string[]
    }

/**
 * A guest's first paint without deleted elements or their images; the Room
 * sends recent tombstones itself. Null when the scene can't be read.
 */
function liveScene(data: string) {
  let scene: { elements?: unknown } | null
  try {
    scene = JSON.parse(data)
  } catch {
    return null
  }
  if (!Array.isArray(scene?.elements)) return null
  const elements = (
    scene.elements as (Record<string, unknown> | null)[]
  ).filter(
    (element): element is Record<string, unknown> =>
      element !== null && !element.isDeleted,
  )
  return {
    data: JSON.stringify({ ...scene, elements }),
    fileIds: referencedFileIds(elements),
  }
}

// Members links open for Team members only.
const shareViewerOf = (member: SpaceMember | null): ShareViewer =>
  member === null
    ? "anonymous"
    : member.spaces.has(TEAM_SPACE)
      ? "team"
      : "other"

/** Resolves a /share/$token visit. "dead" never hints the token existed. */
export async function resolveShareVisit(
  db: Db,
  token: string,
  /** The signed-in member, or null; read only when the link needs it. */
  member: () => Promise<SpaceMember | null>,
): Promise<ShareResolution> {
  const resolved = await resolveShareByToken(db, token)
  // A members link left by a move to a shared space sends a member who can
  // open the drawing on to it, while it is out of the trash; anyone else gets
  // what a dead link gives.
  if (!resolved) {
    const [moved] = await db
      .select({
        id: drawings.id,
        space: drawings.space,
        createdBy: drawings.createdBy,
        deletedAt: drawings.deletedAt,
      })
      .from(shareRedirects)
      .innerJoin(drawings, eq(drawings.id, shareRedirects.drawingId))
      .where(eq(shareRedirects.token, token))
    const visitor = moved && !moved.deletedAt ? await member() : null
    return moved && visitor && canSee(moved, visitor)
      ? { status: "moved", drawingId: moved.id }
      : { status: "dead" }
  }

  const visitor = resolved.audience === "members" ? await member() : null
  const access = resolveShareAccess({
    share: resolved,
    viewer: shareViewerOf(visitor),
  })

  if (access === "dead") return { status: "dead" }
  if (access === "signin")
    return { status: "signin", drawingName: resolved.drawing.name }

  const { id } = resolved.drawing
  // Each later read must still be authorized for this drawing, including
  // the file ID lookup if access changed after we read the scene.
  const liveLink = and(
    eq(shares.token, token),
    eq(shares.drawingId, id),
    eq(shares.audience, resolved.audience),
    isNull(drawings.deletedAt),
    visitor ? exists(teamMembership(db, visitor.id)) : undefined,
  )
  let snapshot = {
    name: resolved.drawing.name,
    data: resolved.drawing.data,
    permission: resolved.permission,
  }
  if (visitor) {
    const [stored] = await db
      .select({
        name: drawings.name,
        data: drawings.data,
        permission: shares.permission,
      })
      .from(shares)
      .innerJoin(drawings, eq(shares.drawingId, drawings.id))
      .where(liveLink)
    if (!stored) return { status: "dead" }
    snapshot = stored
  }
  const { name, data, permission } = snapshot
  if (data === null) return { status: "dead" }
  const live = liveScene(data)
  const files = live?.fileIds.size
    ? await db
        .select({ fileId: drawingFiles.fileId })
        .from(shares)
        .innerJoin(drawings, eq(shares.drawingId, drawings.id))
        .innerJoin(drawingFiles, eq(drawingFiles.drawingId, drawings.id))
        .where(and(liveLink, inArray(drawingFiles.fileId, [...live.fileIds])))
    : []

  return {
    status: "ok",
    audience: resolved.audience,
    permission,
    drawing: { id, name, data: live?.data ?? data },
    storedFileIds: files.map((file) => file.fileId),
  }
}
