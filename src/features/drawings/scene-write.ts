// Solo scene save, kept out of server.ts so tests can drive it directly.

import { randomUUID } from "node:crypto"
import { and, eq, inArray, isNull, notExists, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawingFiles, drawings, shares } from "@/db/schema"
import {
  MAX_DRAWING_IMAGE_BYTES,
  parseFileUpload,
  type RoomFileUpload,
} from "@/features/collab/room-files"
import type { RoomRegistry } from "@/features/collab/room-session"
import { editableBy, inPrivateSpaceOf } from "@/features/spaces/access"
import { bodyToBytes, bytesToDataUrl } from "./file-bytes"
import type { PersistedFile } from "./scene"
import { sceneRevision, storedSceneRevision } from "./scene-revision"
import { parseSceneElements, sceneText } from "./search"

export type SceneWriteResult =
  /**
   * `missingFileIds`: live images with no stored bytes that this save didn't
   * carry either — the client believed they were stored. It resends them.
   */
  | {
      status: "saved"
      missingFileIds: string[]
      /** Not stored: over `MAX_DRAWING_IMAGE_BYTES`. The client flags them `error`. */
      overCapFileIds: string[]
      /** `keepFileIds` images no longer stored: new ones needed their room. */
      evictedFiles: PersistedFile[]
      /** The drawing's new edit time. */
      updatedAt: Date
    }
  /**
   * Refused: the drawing is shared or in Team, so its Room owns the data. Not
   * an error; the client joins it.
   */
  | { status: "shared" }
  /**
   * Refused: a `baseRevision` was given, and the stored scene is neither that
   * version nor this one, or the drawing is gone.
   */
  | { status: "conflict" }

/**
 * Persist a solo edit. Inaccessible and missing ids both throw "Drawing not
 * found", so private drawings can't be probed. Shared and Team drawings are
 * refused.
 *
 * `files` carries only images the client has not stored yet. Ones that fail
 * the room upload's checks are skipped, not fatal: the client flags oversized
 * images itself, and one bad image must not block every later save.
 */
export async function writeDrawingScene(
  db: Db,
  userId: string,
  input: {
    id: string
    data: string
    files: RoomFileUpload[]
    /** Unused images to keep: see `ScenePayload`. */
    keepFileIds?: string[]
    /** Write only over this stored version. Device copies sync with it. */
    baseRevision?: string
  },
  /** The instance's per-image cap. */
  maxImageBytes: number,
  registry?: RoomRegistry,
): Promise<SceneWriteResult> {
  const { id, data: sceneData } = input
  const roomOwnsScene = () =>
    registry?.stoppingLinks.has(id) || registry?.rooms.has(id)
  const startedLive = roomOwnsScene()
  const files = input.files.flatMap((upload) => {
    const parsed = parseFileUpload(upload.fileId, upload, maxImageBytes)
    return parsed.status === "ok" ? [parsed] : []
  })
  const elements = parseSceneElements(sceneData)
  // A retry of a committed write finds its own version stored.
  const revisions = input.baseRevision
    ? [input.baseRevision, await sceneRevision(sceneData)]
    : null

  const save = async (tx: Db) => {
    const now = new Date()

    // Exclude Room drawings before taking a lock. A stale solo tab should
    // be able to join the Room even while it is saving or accepting uploads.
    const live = and(eq(drawings.id, id), isNull(drawings.deletedAt))
    const solo = and(
      live,
      inPrivateSpaceOf(drawings, userId),
      notExists(
        tx.select({ one: sql`1` }).from(shares).where(eq(shares.drawingId, id)),
      ),
    )
    const [target] = await tx
      .select({ id: drawings.id })
      .from(drawings)
      .where(solo)
      .for("no key update")
    if (!target) {
      // Only classify the refusal here. Even if sharing ended in between,
      // we never write without having locked the drawing.
      const [editable] = await tx
        .select({ id: drawings.id })
        .from(drawings)
        .where(and(live, editableBy(drawings, userId)))
      if (editable) return { status: "shared" as const }
      if (revisions) return { status: "conflict" as const }
      throw new Error("Drawing not found")
    }

    // After unsharing, a Room can still be flushing or waiting to retry.
    // Never wait on it under the drawing lock needed by that same flush.
    if (startedLive || roomOwnsScene()) return { status: "shared" as const }

    // A share, save, upload or sweep may have committed while the gate
    // waited for the drawing lock. READ COMMITTED gives this next statement
    // a fresh snapshot for both the guards and the file list.
    const update = tx
      .update(drawings)
      .set({
        data: sceneData,
        searchText: sceneText(elements ?? []),
        updatedAt: now,
      })
      .where(
        and(
          solo,
          revisions
            ? inArray(storedSceneRevision(drawings.data), revisions)
            : undefined,
        ),
      )
      .returning({ id: drawings.id })
    const written = tx.$with("written").as(update)
    const rows = await tx
      .with(written)
      .select({
        fileId: drawingFiles.fileId,
        size: sql<number | null>`octet_length(${drawingFiles.bytes})`,
      })
      .from(written)
      // Bind the id directly so Postgres can use the drawing_files index.
      .leftJoin(drawingFiles, eq(drawingFiles.drawingId, id))
    if (rows.length === 0)
      return { status: revisions ? "conflict" : "shared" } as const

    // A successful write with no files produces one null-extended row.
    const existing = rows.filter(
      (row): row is { fileId: string; size: number } => row.fileId !== null,
    )
    const existingFileIds = new Set(existing.map((row) => row.fileId))
    // Drop only files no live image uses. The payload can miss some: a tab
    // that hasn't fetched a guest's upload yet still keeps its image.
    const referenced = elements && referencedFileIds(elements)
    const unused = referenced
      ? [...existingFileIds].filter((fileId) => !referenced.has(fileId))
      : []
    const kept = unused.filter((fileId) => input.keepFileIds?.includes(fileId))
    const fileIdsToRemove = unused.filter((fileId) => !kept.includes(fileId))
    const rowsOf = (fileIds: string[]) =>
      and(eq(drawingFiles.drawingId, id), inArray(drawingFiles.fileId, fileIds))
    const newFiles = files.filter(
      ({ file }) => !existingFileIds.has(file.fileId),
    )

    if (fileIdsToRemove.length > 0)
      await tx.delete(drawingFiles).where(rowsOf(fileIdsToRemove))

    // Removed images free room for new ones.
    const removed = new Set(fileIdsToRemove)
    let budget = MAX_DRAWING_IMAGE_BYTES
    for (const { fileId, size } of existing)
      if (!removed.has(fileId)) budget -= size
    const needed = newFiles.reduce((sum, file) => sum + file.byteLength, 0)
    // Images in use come before removed ones. Their bytes go to the client,
    // as an undo may still want them.
    let evictedFiles: PersistedFile[] = []
    if (newFiles.length > 0 && needed > budget && kept.length > 0) {
      const evicted = await tx
        .delete(drawingFiles)
        .where(rowsOf(kept))
        .returning({
          fileId: drawingFiles.fileId,
          mimeType: drawingFiles.mimeType,
          bytes: drawingFiles.bytes,
          createdAt: drawingFiles.createdAt,
        })
      evictedFiles = evicted.map(({ bytes, ...file }) => {
        budget += bytes.length
        // PGlite answers with a plain Uint8Array.
        const dataUrl = bytesToDataUrl(file.mimeType, Buffer.from(bytes))
        return { ...file, dataUrl }
      })
    }
    const rowsToInsert = []
    const overCapFileIds: string[] = []
    for (const { file, body, byteLength } of newFiles) {
      if (byteLength > budget) {
        overCapFileIds.push(file.fileId)
        continue
      }
      budget -= byteLength
      rowsToInsert.push({
        id: randomUUID(),
        drawingId: id,
        fileId: file.fileId,
        mimeType: file.mimeType,
        bytes: bodyToBytes(body),
        createdAt: now,
      })
    }

    if (rowsToInsert.length > 0) {
      await tx.insert(drawingFiles).values(rowsToInsert)
    }

    const stored = new Set([
      ...existingFileIds,
      ...rowsToInsert.map((row) => row.fileId),
    ])
    const overCap = new Set(overCapFileIds)
    const missingFileIds = [...(referenced ?? [])].filter(
      (fileId) => !stored.has(fileId) && !overCap.has(fileId),
    )
    return {
      status: "saved" as const,
      missingFileIds,
      overCapFileIds,
      evictedFiles,
      updatedAt: now,
    }
  }
  return db.transaction(save, { isolationLevel: "read committed" })
}

/**
 * File ids of live images in the scene, plus images deleted after
 * `keepDeletedSince` (epoch ms), so an undo still finds their bytes.
 */
export function referencedFileIds(
  elements: readonly Record<string, unknown>[],
  keepDeletedSince = Number.POSITIVE_INFINITY,
): Set<string> {
  return new Set(
    elements.flatMap((el) =>
      el.type === "image" &&
      typeof el.fileId === "string" &&
      (!el.isDeleted ||
        (typeof el.updated === "number" && el.updated > keepDeletedSince))
        ? [el.fileId]
        : [],
    ),
  )
}
