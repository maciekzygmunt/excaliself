// What a Room loads on spin-up and writes back.

import { and, eq, lt, notInArray } from "drizzle-orm"
import type { Db } from "@/db"
import { drawingFiles, drawings } from "@/db/schema"
import { referencedFileIds } from "@/features/drawings/scene-write"
import { sceneText } from "@/features/drawings/search"
import type { AccessRow } from "@/features/spaces/access"
import type { SceneElement } from "./protocol"
import { reconcileElements } from "./reconcile"
import { DELETED_ELEMENT_TIMEOUT_MS } from "./scene-sync"

/**
 * What a Room keeps between saves, so a save reads nothing back. The Room is
 * the scene's only writer while it is open.
 */
export type SaveState = {
  /**
   * The stored scene without its elements: `appState` and the file header.
   * Null after a failed save: a Room that outlives its last seat to retry is
   * no longer the only writer.
   */
  envelope: Record<string, unknown> | null
  /** The images the last save found in use. Null before the first save. */
  fileIds: ReadonlySet<string> | null
  /** When unused images were last dropped, in epoch ms. */
  sweptAt: number
}

/** The stored scene plus what the live badge's access check needs. */
export type StoredScene = {
  elements: SceneElement[]
  saveState: SaveState
  /** Null when the drawing is gone. */
  access: AccessRow | null
  /** False when the stored JSON could not be read. */
  readable: boolean
}

/** Lenient like `restore()`: our own data, so defaults beat dropping elements. */
export function toRoomElements(value: unknown): SceneElement[] {
  if (!Array.isArray(value)) return []
  const elements: SceneElement[] = []
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry))
      continue
    const element = entry as Record<string, unknown>
    if (typeof element.id !== "string" || !element.id) continue
    elements.push({
      ...element,
      id: element.id,
      version: typeof element.version === "number" ? element.version : 1,
      versionNonce:
        typeof element.versionNonce === "number" ? element.versionNonce : 0,
    })
  }
  return elements
}

/** Null when unreadable; a blank drawing is `{}`. */
export function parseStoredObject(
  data: string | null | undefined,
): Record<string, unknown> | null {
  if (!data) return {}
  try {
    const parsed: unknown = JSON.parse(data)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
      return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * Unreadable JSON comes back empty with `readable: false`, so no Room opens
 * on it and that emptiness never overwrites the file.
 */
export function parseStoredScene(data: string | null | undefined): {
  elements: SceneElement[]
  /** Everything else in the scene. */
  envelope: Record<string, unknown>
  readable: boolean
} {
  const stored = parseStoredObject(data)
  if (!stored) return { elements: [], envelope: {}, readable: false }
  const { elements, ...envelope } = stored
  return { elements: toRoomElements(elements), envelope, readable: true }
}

export async function loadRoomScene(
  db: Db,
  drawingId: string,
): Promise<StoredScene> {
  const [drawing] = await db
    .select({
      data: drawings.data,
      space: drawings.space,
      createdBy: drawings.createdBy,
    })
    .from(drawings)
    .where(eq(drawings.id, drawingId))
  const { elements, envelope, readable } = parseStoredScene(drawing?.data)
  return {
    elements,
    readable,
    saveState: { envelope, fileIds: null, sweptAt: 0 },
    access: drawing
      ? { space: drawing.space, createdBy: drawing.createdBy }
      : null,
  }
}

/** An upload can land before its image's scene update, so new rows are kept this long. */
export const FILE_GRACE_MS = 60 * 60 * 1000

/**
 * Writes a Room's scene, bumps `updatedAt` and drops images nothing uses. Not
 * guarded on `deletedAt`, so a trash mid-session keeps guest work for a restore.
 * After a failed save it merges with what is stored, and resolves with that.
 */
export async function saveRoomScene(
  db: Db,
  drawingId: string,
  elements: SceneElement[],
  state: SaveState,
): Promise<SceneElement[] | undefined> {
  const now = Date.now()
  let { envelope } = state
  let scene = elements
  let stored: SceneElement[] | undefined
  // Undo brings a deleted image back as "saved" and nothing re-uploads it,
  // so recent tombstones keep their bytes.
  const usedFileIds = () =>
    referencedFileIds(scene, now - DELETED_ELEMENT_TIMEOUT_MS)
  let used = usedFileIds()
  // Rows go unused when an image leaves the scene, or when an upload's element
  // never arrives. The second leaves no trace here, hence the time limit.
  const sweep =
    !envelope ||
    now - state.sweptAt > FILE_GRACE_MS ||
    [...(state.fileIds ?? [])].some((fileId) => !used.has(fileId))
  const write = (tx: Pick<Db, "update">) =>
    tx
      .update(drawings)
      .set({
        data: JSON.stringify({ ...envelope, elements: scene }),
        searchText: sceneText(scene),
        updatedAt: new Date(now),
      })
      .where(eq(drawings.id, drawingId))

  state.envelope = null
  if (sweep)
    await db.transaction(async (tx) => {
      if (!envelope) {
        const [drawing] = await tx
          .select({ data: drawings.data })
          .from(drawings)
          .where(eq(drawings.id, drawingId))
          .for("update")
        const parsed = parseStoredScene(drawing?.data)
        envelope = parsed.envelope
        stored = parsed.elements
        scene = reconcileElements(stored, elements, {})
        used = usedFileIds()
      }
      await write(tx)
      await tx
        .delete(drawingFiles)
        .where(
          and(
            eq(drawingFiles.drawingId, drawingId),
            lt(drawingFiles.createdAt, new Date(now - FILE_GRACE_MS)),
            notInArray(drawingFiles.fileId, [...used]),
          ),
        )
    })
  else await write(db)

  // Only once it is stored: a failed save must sweep again.
  state.envelope = envelope
  state.fileIds = used
  if (sweep) state.sweptAt = now
  return stored
}
