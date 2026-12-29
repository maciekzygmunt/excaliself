import { createHash } from "node:crypto"
import type { LibraryItem } from "@excalidraw/excalidraw/types"
import { desc, inArray } from "drizzle-orm"
import type { Db } from "@/db"
import { libraryItems } from "@/db/schema"
import type { SceneElement } from "@/features/collab/protocol"
import { MAX_ROOM_SCENE_BYTES } from "@/features/collab/room-session"
import {
  MAX_LIBRARY_BYTES,
  MAX_LIBRARY_ITEM_BYTES,
} from "@/features/library/limits"
import { itemTooLarge, saveLibraryChange } from "@/features/library/store"
import { instantiateLibraryItem, libraryItemSize } from "./scene/library"
import { MAX_ELEMENTS, ref, SceneInputError } from "./scene/skeleton"

/** Enough to tell unnamed items apart and lay them out, without geometry. */
function describeItem(id: string, item: LibraryItem) {
  const live = item.elements.filter((element) => !element.isDeleted)
  // Saves check only an element's id and type, so text may be missing.
  const text = (
    live.find((el) => el.type === "text") as { text?: unknown } | undefined
  )?.text
  return {
    id,
    name: item.name?.slice(0, 200) || null,
    elementCount: live.length,
    types: [...new Set(live.map(({ type }) => type))].sort(),
    sampleText: typeof text === "string" ? text.slice(0, 120) : null,
    // null: malformed elements.
    size: libraryItemSize(item.elements),
  }
}

/** Newest first, as the Library panel shows them. */
export async function listLibraryItems(db: Db, limit: number, offset: number) {
  const rows = await db
    .select({ id: libraryItems.id, item: libraryItems.item })
    .from(libraryItems)
    .orderBy(desc(libraryItems.seq))
    .limit(limit + 1)
    .offset(offset)
  const more = rows.length > limit
  if (more) rows.pop()
  return {
    items: rows.map(({ id, item }) => describeItem(id, item)),
    nextOffset: more ? offset + limit : null,
  }
}

type Placement = { id: string; x: number; y: number }

/** Copies of the placed items; `added` elements already count toward the cap. */
export async function planLibraryPlacements(
  db: Db,
  placements: Placement[],
  added: number,
) {
  const ids = [...new Set(placements.map(({ id }) => id))]
  const rows = ids.length
    ? await db.select().from(libraryItems).where(inArray(libraryItems.id, ids))
    : []
  const sources = new Map(rows.map(({ id, item }) => [id, item]))
  const elements: SceneElement[] = []
  /** Per element: the index of the placement it copies. */
  const owners: number[] = []
  const changes: string[] = []
  let bytes = 0
  for (const [index, { id, x, y }] of placements.entries()) {
    const item = sources.get(id)
    if (!item)
      throw new SceneInputError(
        `Unknown Team library id "${id}". Use list_library_items.`,
      )
    // Excalidraw's library keeps no image files, so a copy would be blank.
    if (item.elements.some((el) => el.type === "image" && !el.isDeleted))
      throw new SceneInputError(
        `Library item "${id}" has an image. Images in library items are not supported.`,
      )
    const copies = instantiateLibraryItem(item.elements, x, y)
    if (added + elements.length + copies.length > MAX_ELEMENTS)
      throw new SceneInputError(
        `Add at most ${MAX_ELEMENTS} elements, including library contents.`,
      )
    bytes += Buffer.byteLength(JSON.stringify(copies))
    if (bytes > MAX_ROOM_SCENE_BYTES)
      throw new SceneInputError(
        "The expanded library items exceed the scene size limit.",
      )
    elements.push(...copies)
    owners.push(...copies.map(() => index))
    // Names can be long, and each placement repeats it.
    const name = item.name?.slice(0, 200) || id
    changes.push(`Add library item ${name} at (${x}, ${y})`)
  }
  return { elements, owners, changes }
}

/** JSON with sorted keys, so equal content gives equal text whatever the key order. */
const canonical = (value: unknown) =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : v,
  )

/** What makes two items the same item: name and elements. */
const fingerprint = (item: Pick<LibraryItem, "name" | "elements">) =>
  canonical({ name: item.name || null, elements: item.elements })

type Draft = {
  item: Omit<LibraryItem, "id">
  fingerprint: string
  /** The file's id for the item, if it is a usable one. */
  fileId?: string
  /** Derived from the content, so a retry picks the same one. */
  contentId: string
}

const objectOf = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

// Match Excalidraw's legacy names so placement can remap arrow ids too.
// Leave malformed values for the element validator to report by field.
function normalizeLegacyElement(value: unknown) {
  const element = objectOf(value)
  if (!element) return value
  const { boundElementIds, ...rest } = element
  if (rest.type === "draw") rest.type = "line"
  if (boundElementIds == null) return rest
  if (!Array.isArray(boundElementIds)) return value
  return {
    ...rest,
    boundElements: boundElementIds.map((id) => ({ id, type: "arrow" })),
  }
}

/**
 * Reads a .excalidrawlib file (version 2 `libraryItems`, or version 1
 * `library`). Throws SceneInputError naming every item that can't be
 * imported, image items first.
 */
function parseLibraryFile(input: string | object): Draft[] {
  let json: unknown = input
  if (typeof input === "string")
    try {
      json = JSON.parse(input)
    } catch {
      throw new SceneInputError("The library is not valid JSON.")
    }
  const file = objectOf(json)
  if (!file) throw new SceneInputError("The library must be a JSON object.")
  if (file.type !== undefined && file.type !== "excalidrawlib")
    throw new SceneInputError(
      'Not a .excalidrawlib file: "type" must be "excalidrawlib". To import a .excalidraw drawing, use import_scene.',
    )
  const key = Array.isArray(file.libraryItems) ? "libraryItems" : "library"
  const list = file[key]
  if (!Array.isArray(list) || list.length === 0)
    throw new SceneInputError('The library has no items in "libraryItems".')

  const now = Date.now()
  const withImages: string[] = []
  const problems: string[] = []
  const drafts = list.flatMap((raw, index): Draft[] => {
    // Version 1 items are bare element lists.
    const source = Array.isArray(raw) ? { elements: raw } : objectOf(raw)
    const name =
      typeof source?.name === "string" && source.name ? source.name : undefined
    const label = `${key}[${index}]${name ? ` "${name.slice(0, 80)}"` : ""}`
    if (!source || !Array.isArray(source.elements)) {
      problems.push(`${label}: needs "elements", a list of elements.`)
      return []
    }
    // Reject the whole file even if an image lacks the usual element fields.
    if (
      source.elements.some((element) => objectOf(element)?.type === "image")
    ) {
      withImages.push(label)
      return []
    }
    const elements = source.elements
      .filter((element) => objectOf(element)?.isDeleted !== true)
      .map(normalizeLegacyElement) as LibraryItem["elements"][number][]
    if (elements.length > MAX_ELEMENTS) {
      problems.push(
        `${label}: placement allows at most ${MAX_ELEMENTS} elements.`,
      )
      return []
    }
    const fileId = ref.safeParse(source.id).data
    const item = {
      status:
        source.status === "published"
          ? ("published" as const)
          : ("unpublished" as const),
      created:
        typeof source.created === "number" && Number.isFinite(source.created)
          ? source.created
          : now,
      ...(name ? { name } : {}),
      elements,
    }
    if (itemTooLarge({ ...item, id: fileId ?? "" })) {
      problems.push(
        `${label}: over ${MAX_LIBRARY_ITEM_BYTES / 1024 / 1024} MB, the most one item can be.`,
      )
      return []
    }
    try {
      // The same check as placing it, so every id this returns can be placed.
      instantiateLibraryItem(elements, 0, 0)
    } catch (error) {
      if (!(error instanceof SceneInputError)) throw error
      problems.push(`${label}: ${error.message}`)
      return []
    }
    const print = fingerprint(item)
    return [
      {
        item,
        fingerprint: print,
        fileId,
        contentId: createHash("sha256")
          .update(JSON.stringify(fileId ?? null))
          .update(print)
          .digest("base64url")
          .slice(0, 21),
      },
    ]
  })
  if (withImages.length > 0)
    problems.unshift(
      `These items have image elements, which library items can't hold: ${withImages.join(", ")}.`,
    )
  if (problems.length > 0)
    throw new SceneInputError(
      `Nothing was added. Fix these items and import again:\n${problems.join("\n")}`,
    )
  return drafts
}

/**
 * Adds a .excalidrawlib file's items to the Team library, all or none.
 * Match retries by file id and content. If the file id is taken or missing,
 * use a content-derived id instead. Never replace a teammate's item.
 */
export async function importLibrary(
  db: Db,
  memberId: string,
  input: string | object,
) {
  const drafts = parseLibraryFile(input)
  const saved = await saveLibraryChange(db, memberId, async (tx) => {
    const candidates = [
      ...new Set(drafts.flatMap((d) => [d.fileId ?? d.contentId, d.contentId])),
    ]
    const rows = await tx
      .select()
      .from(libraryItems)
      .where(inArray(libraryItems.id, candidates))
    const known = new Map(
      rows.map(({ id, item }) => [
        id,
        { item, fingerprint: fingerprint(item) },
      ]),
    )
    const add: LibraryItem[] = []
    const results = drafts.map(
      ({ fileId, contentId, fingerprint, item: draft }) => {
        // Check both before using a free file id. A previous import may have
        // used the fallback while another item still occupied that id.
        for (const id of [fileId, contentId]) {
          if (!id) continue
          const current = known.get(id)
          if (current?.fingerprint === fingerprint)
            return { status: "existing" as const, id, item: current.item }
        }
        const id = fileId && !known.has(fileId) ? fileId : contentId
        if (known.has(id))
          throw new Error("Two library items share a content id.")
        const item = { ...draft, id }
        known.set(id, { item, fingerprint })
        add.push(item)
        return { status: "added" as const, id, item }
      },
    )
    return { change: { add, remove: [] }, value: results }
  })
  switch (saved.status) {
    case "saved":
      return {
        added: saved.value.filter(({ status }) => status === "added").length,
        existing: saved.value.filter(({ status }) => status === "existing")
          .length,
        items: saved.value.map(({ status, id, item }) => ({
          status,
          ...describeItem(id, item),
        })),
      }
    case "rate-limited":
      throw new Error(
        "Too many Team library changes this minute. Nothing was added. Wait a minute, then import again.",
      )
    case "item-too-large":
      throw new Error(
        `An item is over ${MAX_LIBRARY_ITEM_BYTES / 1024 / 1024} MB. Nothing was added.`,
      )
    case "full":
      throw new Error(
        `The Team library would be over ${MAX_LIBRARY_BYTES / 1024 / 1024} MB, its limit. Nothing was added. A member can remove items in the Library panel to make room.`,
      )
  }
}
