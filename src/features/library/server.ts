"use server"

import type { LibraryItem } from "@excalidraw/excalidraw/types"
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { db } from "@/db"
import { TEAM_SPACE } from "@/db/schema"
import { memberSpaces } from "@/features/spaces/access"
import { COMPRESS_HEADER, LONG_ANSWER } from "@/lib/compress-response"
import { authMiddleware } from "@/middleware/auth"
import { m } from "@/paraglide/messages"
import {
  LIBRARY_VERSION_HEADER,
  MAX_LIBRARY_BYTES,
  MAX_LIBRARY_ITEM_BYTES,
} from "./limits"
import { readLibrary, saveLibraryChange } from "./store"

// Enough of Excalidraw's LibraryItem to render; the rest is stored as is.
const libraryItemShape = z.looseObject({
  id: z.string().min(1),
  status: z.enum(["published", "unpublished"]),
  elements: z.array(z.looseObject({ id: z.string(), type: z.string() })).min(1),
  created: z.number(),
  name: z.string().optional(),
})
const libraryItem = z.custom<LibraryItem>(
  (value) => libraryItemShape.safeParse(value).success,
)

const libraryResponse = async (member?: { userId: string }) => {
  const library = await readLibrary(db, member ?? "after-save")
  if (!library) return notInTeam()
  return new Response(library.json, {
    headers: {
      "content-type": "application/json",
      [LIBRARY_VERSION_HEADER]: String(library.version),
      ...(library.json.length > LONG_ANSWER && { [COMPRESS_HEADER]: "1" }),
    },
  })
}

const MiB = 1024 * 1024

/** Why a change was not saved, for the editor to show, in the member's language. */
const refusal = (status: 403 | 413 | 429, message: string) =>
  new Response(message, { status })

/** Members outside Team never see or change the library. */
const notInTeam = () => new Response(null, { status: 403 })

/**
 * The team library as a JSON array of items, newest first. Team members
 * only: guests and members of other spaces never see it.
 */
export const getLibrary = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) =>
    libraryResponse({ userId: context.session.user.id }),
  )

/**
 * Adds and removes items, so members editing at once never overwrite each
 * other. Re-adding an item replaces it in place. Answers with the new library
 * like `getLibrary`, or a refusal (403, 413, 429) whose text says why.
 */
export const changeLibrary = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({ add: z.array(libraryItem), remove: z.array(z.string()) }),
  )
  .handler(async ({ data, context }) => {
    const spaces = await memberSpaces(db, context.session.user.id)
    const permission = spaces.get(TEAM_SPACE)
    if (!permission) return notInTeam()
    if (permission === "view") return refusal(403, m.library_error_view_only())
    const saved = await saveLibraryChange(
      db,
      context.session.user.id,
      async () => ({ change: data, value: null }),
    )
    switch (saved.status) {
      case "saved":
        return libraryResponse()
      case "rate-limited":
        return refusal(429, m.library_error_rate_limited())
      case "item-too-large":
        return refusal(
          413,
          m.library_error_item_too_large({ max: MAX_LIBRARY_ITEM_BYTES / MiB }),
        )
      case "full":
        return refusal(
          413,
          m.library_error_full({ max: MAX_LIBRARY_BYTES / MiB }),
        )
    }
  })
