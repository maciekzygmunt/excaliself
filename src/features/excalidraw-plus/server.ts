"use server"

// The Excalidraw+ import. The client scans once, then imports scene by scene
// so it can show progress; the key rides along on each call and is never
// stored.

import { createServerFn } from "@tanstack/react-start"
import { and, inArray } from "drizzle-orm"
import { z } from "zod"
import { db } from "@/db"
import { drawings } from "@/db/schema"
import { env } from "@/env"
import { notifyDrawings, notifySpaces } from "@/features/list-updates/notify"
import { FOLDERS_CHANGED } from "@/features/list-updates/protocol"
import { visibleTo } from "@/features/spaces/access"
import { mapPool } from "@/lib/map-pool"
import { authMiddleware } from "@/middleware/auth"
import { m } from "@/paraglide/messages"
import {
  ExcalidrawPlusError,
  excalidrawPlusApi,
  PRIVATE_COLLECTION,
} from "./api"
import { canImportShared, type ImportScene, importScene } from "./import"

// Collections listed at once; the API limits how fast a key may call it.
const SCAN_CONCURRENCY = 4

const apiKey = z.string().trim().min(1).max(1000)

export type ScannedScene = ImportScene & { imported: boolean }

/**
 * Every scene this member may import with the key, each flagged when they
 * already have it. Members get only their private collection.
 */
export const scanExcalidrawPlus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ apiKey }))
  .handler(async ({ data, context }) =>
    readableErrors(async () => {
      const userId = context.session.user.id
      const api = excalidrawPlusApi(env.EXCALIDRAW_PLUS_API_URL, data.apiKey)
      const shared = await canImportShared(db, userId)
      if (!shared && api.keyType === "workspace")
        throw new Error(m.settings_import_error_workspace_key())
      const collections = shared
        ? (await api.collections()).filter(
            (collection) => collection.id !== PRIVATE_COLLECTION,
          )
        : []
      if (api.keyType === "personal")
        collections.push({ id: PRIVATE_COLLECTION, name: "Private" })

      const scenes = new Map<string, ImportScene>()
      // Merged in collection order: a scene in two keeps its first.
      const scenesOf = await mapPool(collections, SCAN_CONCURRENCY, ({ id }) =>
        api.scenesIn(id),
      )
      for (const [index, collection] of collections.entries()) {
        for (const scene of scenesOf[index]) {
          if (!scenes.has(scene.id))
            scenes.set(scene.id, { ...scene, collection })
        }
      }

      const imported = new Set<string>()
      if (scenes.size > 0) {
        const rows = await db
          .select({ id: drawings.excalidrawPlusId })
          .from(drawings)
          .where(
            and(
              inArray(drawings.excalidrawPlusId, [...scenes.keys()]),
              visibleTo(drawings, userId),
            ),
          )
        for (const row of rows) if (row.id) imported.add(row.id)
      }

      return {
        keyType: api.keyType,
        scenes: [...scenes.values()].map(
          (scene): ScannedScene => ({
            ...scene,
            imported: imported.has(scene.id),
          }),
        ),
      }
    }),
  )

export const importExcalidrawPlusScene = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      apiKey,
      scene: z.object({
        id: z.string().min(1).max(200),
        name: z.string().max(1000),
        created: z.coerce.date().optional(),
        updated: z.coerce.date().optional(),
        pinned: z.boolean(),
        collection: z.object({
          id: z.string().min(1).max(200),
          name: z.string().max(1000),
        }),
      }),
    }),
  )
  .handler(async ({ data, context }) =>
    readableErrors(async () => {
      const content = await excalidrawPlusApi(
        env.EXCALIDRAW_PLUS_API_URL,
        data.apiKey,
      )
        .sceneContent(data.scene.id)
        .catch((error: unknown) => {
          // Only an error's message reaches the client, so the import page
          // gets a rejected key as a result it can stop on.
          if (error instanceof ExcalidrawPlusError && error.status === 401)
            return null
          throw error
        })
      if (!content) return { status: "key-rejected" as const }
      const userId = context.session.user.id
      const result = await importScene(db, userId, {
        scene: data.scene,
        content,
      })
      if (result.status === "imported") {
        await notifyDrawings(db, [result.id])
        // The first scene of a collection makes its folder.
        notifySpaces(userId, [result.space], FOLDERS_CHANGED)
      }
      return result
    }),
  )

/** A response this import can't read reaches the client as one plain sentence. */
async function readableErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof z.ZodError)
      throw new Error(m.settings_import_error_unreadable())
    throw error
  }
}
