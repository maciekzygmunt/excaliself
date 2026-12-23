// Private drawings kept in this browser's IndexedDB, so they open offline and
// edits survive until the server stores them. Images live in their own store,
// so a draft write only touches the bytes that changed.

import type { PersistedFile, ScenePayload } from "@/features/drawings/scene"

export type DeviceDrawing = {
  owner: string
  id: string
  name: string
  data: string
  /** The server version this copy builds on. Null: made on this device. */
  baseRevision: string | null
  /** "pending": holds edits the server has not stored. */
  status: "clean" | "pending"
  /** The editor session that wrote the latest draft. */
  writer?: string
  /** Its stored images. Missing on copies kept before this was recorded. */
  fileIds?: readonly string[]
}

type StoredFile = PersistedFile & { owner: string; drawingId: string }

const DRAWINGS = "drawings"
const FILES = "files"
const accountKey = "excaliself:offline-account"
const enabledKey = "excaliself:offline-enabled"

/** HTTPS or localhost, with IndexedDB. */
export function canKeepDeviceDrawings() {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "indexedDB" in window
  )
}

// Read once per page load: the Settings switch reloads the page.
let enabled: boolean | undefined

/** Offline drawings are opt-in per browser, in Settings. */
export function supportsDeviceDrawings() {
  if (!canKeepDeviceDrawings()) return false
  if (enabled === undefined) {
    try {
      enabled = localStorage.getItem(enabledKey) === "1"
    } catch {
      enabled = false
    }
  }
  return enabled
}

// Another tab turned it off: stop keeping drawings in this one too.
if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => {
    if (event.key === enabledKey && event.newValue !== "1") enabled = false
  })

/** Takes effect on the next page load. */
export function setDeviceDrawingsEnabled(on: boolean) {
  if (on) localStorage.setItem(enabledKey, "1")
  else localStorage.removeItem(enabledKey)
}

/** The signed-in account, kept for the offline page, which can't ask the server. */
export function deviceAccount() {
  try {
    return localStorage.getItem(accountKey)
  } catch {
    return null
  }
}

export function setDeviceAccount(owner: string | null) {
  try {
    if (owner) localStorage.setItem(accountKey, owner)
    else localStorage.removeItem(accountKey)
  } catch {
    // Storage can be off. The online editor still works.
  }
}

const changes = new EventTarget()
let channel: BroadcastChannel | undefined

// Opened by writers too, so other tabs hear their writes.
function openChannel() {
  if (!channel) {
    channel = new BroadcastChannel("excaliself:offline-drawings")
    channel.onmessage = () => changes.dispatchEvent(new Event("change"))
  }
  return channel
}

/** Calls `listener` after any tab changes the device drawings. */
export function subscribeToDeviceDrawings(listener: () => void) {
  openChannel()
  changes.addEventListener("change", listener)
  return () => changes.removeEventListener("change", listener)
}

let database: Promise<IDBDatabase> | undefined

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("excaliself:offline", 1)
    request.onupgradeneeded = () => {
      const db = request.result
      const drawings = db.createObjectStore(DRAWINGS, {
        keyPath: ["owner", "id"],
      })
      drawings.createIndex("names", ["owner", "name", "id"])
      drawings.createIndex("status", ["owner", "status"])
      db.createObjectStore(FILES, { keyPath: ["owner", "drawingId", "fileId"] })
    }
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close()
        database = undefined
      }
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
  }).catch((error) => {
    database = undefined
    throw error
  })
  return database
}

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

type Stores = {
  drawings: IDBObjectStore
  files: IDBObjectStore
  /** Call after a write: every tab hears of it once it commits. */
  changed: () => void
}

/** Runs `body` in one transaction; resolves once it commits. */
async function transact<T>(
  mode: IDBTransactionMode,
  body: (stores: Stores) => Promise<T>,
): Promise<T> {
  return run([DRAWINGS, FILES], mode, (tx, changed) =>
    body({
      drawings: tx.objectStore(DRAWINGS),
      files: tx.objectStore(FILES),
      changed,
    }),
  )
}

/** As `transact`, without locking the images. */
async function transactRecords<T>(
  mode: IDBTransactionMode,
  body: (stores: Omit<Stores, "files">) => Promise<T>,
): Promise<T> {
  return run([DRAWINGS], mode, (tx, changed) =>
    body({ drawings: tx.objectStore(DRAWINGS), changed }),
  )
}

async function run<T>(
  stores: string[],
  mode: IDBTransactionMode,
  body: (tx: IDBTransaction, changed: () => void) => Promise<T>,
): Promise<T> {
  const tx = (await openDatabase()).transaction(stores, mode)
  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error("Device write aborted"))
  })
  let wrote = false
  let result: T
  try {
    result = await body(tx, () => {
      wrote = true
    })
  } catch (error) {
    committed.catch(() => {})
    try {
      tx.abort()
    } catch {
      // Already aborted by the failed request.
    }
    throw error
  }
  await committed
  if (wrote) {
    changes.dispatchEvent(new Event("change"))
    openChannel().postMessage("change")
  }
  return result
}

const filesOf = (owner: string, id: string) =>
  IDBKeyRange.bound([owner, id], [owner, id, []])

async function storedFileIds(files: IDBObjectStore, owner: string, id: string) {
  const keys = await done(files.getAllKeys(filesOf(owner, id)))
  return new Set(keys.map((key) => (key as [string, string, string])[2]))
}

function sameIds(a: Iterable<string>, b: readonly string[]) {
  const ids = new Set(a)
  return ids.size === b.length && b.every((fileId) => ids.has(fileId))
}

function putFiles(
  files: IDBObjectStore,
  owner: string,
  drawingId: string,
  list: readonly PersistedFile[],
) {
  for (const { fileId, mimeType, dataUrl } of list)
    files.put({ owner, drawingId, fileId, mimeType, dataUrl } as StoredFile)
}

export const readDeviceDrawing = (owner: string, id: string) =>
  transact("readonly", async ({ drawings, files }) => {
    const drawing: DeviceDrawing | undefined = await done(
      drawings.get([owner, id]),
    )
    if (!drawing) return undefined
    const stored: StoredFile[] = await done(files.getAll(filesOf(owner, id)))
    return {
      ...drawing,
      files: stored.map(({ fileId, mimeType, dataUrl }) => ({
        fileId,
        mimeType,
        dataUrl,
      })),
    }
  })

/** The record without its images. */
export const deviceDrawingRecord = (owner: string, id: string) =>
  transactRecords(
    "readonly",
    ({ drawings }): Promise<DeviceDrawing | undefined> =>
      done(drawings.get([owner, id])),
  )

/** Names only: a key cursor on the names index never loads scenes or images. */
export const listDeviceDrawings = (owner: string) =>
  transactRecords(
    "readonly",
    ({ drawings }) =>
      new Promise<{ id: string; name: string }[]>((resolve, reject) => {
        const list: { id: string; name: string }[] = []
        const cursor = drawings
          .index("names")
          .openKeyCursor(IDBKeyRange.bound([owner], [owner, []]))
        cursor.onsuccess = () => {
          if (!cursor.result) return resolve(list)
          const [, name, id] = cursor.result.key as [string, string, string]
          list.push({ id, name })
          cursor.result.continue()
        }
        cursor.onerror = () => reject(cursor.error)
      }),
  )

export const listPendingDeviceDrawings = (owner: string) =>
  transactRecords("readonly", async ({ drawings }) => {
    // An index's getAllKeys gives primary keys: [owner, id].
    const keys = await done(
      drawings.index("status").getAllKeys([owner, "pending"]),
    )
    return keys.map((key) => (key as [string, string])[1])
  })

/**
 * Whether `keepDeviceDrawing` has nothing to write: the copy holds edits the
 * server lacks, or this same version with all its images.
 */
async function isKept(
  files: IDBObjectStore,
  current: DeviceDrawing | undefined,
  baseRevision: string,
  fileIds: readonly string[],
) {
  if (!current) return false
  if (current.status === "pending") return true
  return (
    current.baseRevision === baseRevision &&
    sameIds(await storedFileIds(files, current.owner, current.id), fileIds)
  )
}

/** Asked before fetching the images for `keepDeviceDrawing`. */
export const isDeviceDrawingKept = (
  owner: string,
  id: string,
  baseRevision: string,
  fileIds: readonly string[],
) =>
  transact("readonly", async ({ drawings, files }) =>
    isKept(files, await done(drawings.get([owner, id])), baseRevision, fileIds),
  )

/**
 * Keeps the server's version of a drawing an editor opened. A copy with
 * edits the server lacks stays as it is. A kept copy's name follows the
 * drawing list instead: see `renameDeviceDrawing`.
 */
export function keepDeviceDrawing(
  owner: string,
  drawing: { id: string; name: string; data: string; files: PersistedFile[] },
  baseRevision: string,
) {
  const { id, name, data } = drawing
  const fileIds = drawing.files.map((file) => file.fileId)
  return transact("readwrite", async ({ drawings, files, changed }) => {
    const current: DeviceDrawing | undefined = await done(
      drawings.get([owner, id]),
    )
    if (await isKept(files, current, baseRevision, fileIds)) return
    drawings.put({
      owner,
      id,
      name: current?.name ?? name,
      data,
      baseRevision,
      status: "clean",
      fileIds,
    } satisfies DeviceDrawing)
    files.delete(filesOf(owner, id))
    putFiles(files, owner, id, drawing.files)
    changed()
  })
}

/** Follows a rename made online. Unsent edits stay as they are. */
export function renameDeviceDrawing(owner: string, id: string, name: string) {
  return transactRecords("readwrite", async ({ drawings, changed }) => {
    const current: DeviceDrawing | undefined = await done(
      drawings.get([owner, id]),
    )
    if (!current || current.name === name) return
    drawings.put({ ...current, name })
    changed()
  })
}

type DraftScene = Pick<
  ScenePayload,
  "data" | "files" | "fileIds" | "keepFileIds"
>

/**
 * Stores an edit. False when the drawing isn't kept on this device. A writer
 * taking over from another brings `base`, the version its edits build on;
 * its own later drafts keep the base its saves advanced.
 */
export const writeDeviceDraft = (
  owner: string,
  id: string,
  scene: DraftScene,
  writer: string,
  base: string | null,
) =>
  // It may take two transactions, so tabs take turns and the later draft wins.
  navigator.locks.request(`excaliself:offline-draft:${owner}:${id}`, () =>
    storeDraft(owner, id, scene, writer, base),
  )

async function storeDraft(
  owner: string,
  id: string,
  scene: DraftScene,
  writer: string,
  base: string | null,
) {
  // By id: an image the canvas is still loading keeps its bytes here.
  const used = new Set([...scene.fileIds, ...scene.keepFileIds])
  const draftOf = (current: DeviceDrawing): DeviceDrawing => ({
    ...current,
    data: scene.data,
    status: "pending",
    writer,
    baseRevision: current.writer === writer ? current.baseRevision : base,
  })
  // Most edits leave the images alone, so the first try never locks them.
  // It gives back the record when they did change.
  const seen = await transactRecords(
    "readwrite",
    async ({ drawings, changed }) => {
      const current: DeviceDrawing | undefined = await done(
        drawings.get([owner, id]),
      )
      if (!current) return false
      const held = current.fileIds
      if (
        !held?.every((fileId) => used.has(fileId)) ||
        !scene.files.every(({ fileId }) => held.includes(fileId))
      )
        return current
      if (current.data !== scene.data) {
        drawings.put(draftOf(current))
        changed()
      }
      return true
    },
  )
  if (typeof seen === "boolean") return seen
  return transact("readwrite", async ({ drawings, files, changed }) => {
    const current: DeviceDrawing | undefined = await done(
      drawings.get([owner, id]),
    )
    if (!current) return false
    // Another tab kept the server's version since the first try. This edit
    // doesn't build on it.
    const moved = current.data !== seen.data
    const storedIds = await storedFileIds(files, owner, id)
    const added = scene.files.filter((file) => !storedIds.has(file.fileId))
    drawings.put({
      ...(current.data !== scene.data || added.length > 0
        ? draftOf(moved ? { ...seen, name: current.name } : current)
        : current),
      fileIds: [
        ...[...storedIds].filter((fileId) => used.has(fileId)),
        ...added.map((file) => file.fileId),
      ],
    })
    putFiles(files, owner, id, added)
    for (const fileId of storedIds)
      if (!used.has(fileId)) files.delete([owner, id, fileId])
    changed()
    return true
  })
}

/** Adds images the server already holds. Not an edit, so the status stays. */
export async function addDeviceImages(
  owner: string,
  id: string,
  images: readonly PersistedFile[],
) {
  // Most opens find them all here already, and need no lock on the images.
  const listed = (await deviceDrawingRecord(owner, id))?.fileIds
  if (images.every(({ fileId }) => listed?.includes(fileId))) return
  return transact("readwrite", async ({ drawings, files }) => {
    const current: DeviceDrawing | undefined = await done(
      drawings.get([owner, id]),
    )
    if (!current) return
    const storedIds = await storedFileIds(files, owner, id)
    const added = images.filter((image) => !storedIds.has(image.fileId))
    putFiles(files, owner, id, added)
    drawings.put({
      ...current,
      fileIds: [...storedIds, ...added.map((image) => image.fileId)],
    })
  })
}

/**
 * The server stored `saved` at `revision`, written by `writer`. Clean if the
 * copy holds just that. A later draft of the same writer builds on it; one
 * of another editor keeps its base, so its upload can't overwrite this save.
 */
export async function markDeviceDrawingSaved(
  owner: string,
  id: string,
  saved: {
    data: string
    fileIds: readonly string[]
    /** Removed images, for undo: the copy may hold them or not. */
    keepFileIds?: readonly string[]
  },
  revision: string,
  writer: string | undefined,
) {
  // An older copy doesn't list its images, so those are read first.
  const listed = (await deviceDrawingRecord(owner, id))?.fileIds
  const olderIds = listed
    ? []
    : await transact("readonly", async ({ files }) => [
        ...(await storedFileIds(files, owner, id)),
      ])
  return transactRecords("readwrite", async ({ drawings, changed }) => {
    const current: DeviceDrawing | undefined = await done(
      drawings.get([owner, id]),
    )
    if (!current) return
    const fileIds = current.fileIds ?? olderIds
    const same =
      current.data === saved.data &&
      saved.fileIds.every((fileId) => fileIds.includes(fileId)) &&
      fileIds.every(
        (fileId) =>
          saved.fileIds.includes(fileId) || saved.keepFileIds?.includes(fileId),
      )
    if (!same && current.writer !== writer) return
    drawings.put({
      ...current,
      baseRevision: revision,
      status: same ? "clean" : "pending",
      fileIds,
    })
    changed()
  })
}

export function createDeviceDrawing(owner: string, name: string) {
  const drawing: DeviceDrawing = {
    owner,
    id: crypto.randomUUID(),
    name,
    data: JSON.stringify({ elements: [], appState: {} }),
    baseRevision: null,
    status: "pending",
    fileIds: [],
  }
  return transactRecords("readwrite", async ({ drawings, changed }) => {
    drawings.put(drawing)
    changed()
    return drawing
  })
}

/**
 * Turns a copy whose server version moved on into a new drawing, so the
 * next sync uploads it beside the original instead of over it.
 */
export function moveToNewDeviceDrawing(
  owner: string,
  id: string,
  name: string,
) {
  return transact("readwrite", async ({ drawings, files, changed }) => {
    const current: DeviceDrawing | undefined = await done(
      drawings.get([owner, id]),
    )
    if (!current) return undefined
    const stored: StoredFile[] = await done(files.getAll(filesOf(owner, id)))
    const copy: DeviceDrawing = {
      ...current,
      id: crypto.randomUUID(),
      name,
      baseRevision: null,
      status: "pending",
    }
    drawings.delete([owner, id])
    files.delete(filesOf(owner, id))
    drawings.put(copy)
    putFiles(files, owner, copy.id, stored)
    changed()
    return copy
  })
}

/** Drops a copy that holds no unsaved edits. */
export async function forgetDeviceDrawing(owner: string, id: string) {
  // Checked first: usually there is nothing to drop, and no lock to take.
  if ((await deviceDrawingRecord(owner, id))?.status !== "clean") return
  return transact("readwrite", async ({ drawings, files, changed }) => {
    const current: DeviceDrawing | undefined = await done(
      drawings.get([owner, id]),
    )
    if (current?.status !== "clean") return
    drawings.delete([owner, id])
    files.delete(filesOf(owner, id))
    changed()
  })
}

/** Drops every copy an account kept. For an account that was deleted. */
export function purgeDeviceDrawings(owner: string) {
  const all = IDBKeyRange.bound([owner], [owner, []])
  return transact("readwrite", async ({ drawings, files, changed }) => {
    drawings.delete(all)
    files.delete(all)
    changed()
  })
}
