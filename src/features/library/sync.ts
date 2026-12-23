import type { LibraryItem, LibraryItems } from "@excalidraw/excalidraw/types"
import type { Library } from "./queries"

export type LibraryChange = { add: LibraryItem[]; remove: string[] }

/** What turns `prev` into `next`, by item id. New items keep `next`'s order. */
export function diffLibrary(
  prev: LibraryItems,
  next: LibraryItems,
): LibraryChange {
  const prevIds = new Set(prev.map((item) => item.id))
  const nextIds = new Set(next.map((item) => item.id))
  return {
    add: next.filter((item) => !prevIds.has(item.id)),
    remove: prev.filter((item) => !nextIds.has(item.id)).map(({ id }) => id),
  }
}

const sameItems = (a: LibraryItems, b: LibraryItems) =>
  a.length === b.length && a.every((item, i) => item.id === b[i].id)

/**
 * Keeps the editor's Library panel and the team library in step. Panel edits
 * go up as adds and removes, one save at a time. The newest library heard,
 * from a load or a save's answer, comes back down and replaces the panel, but
 * never while a save is in flight. A failed save puts it back too.
 */
export function createLibrarySync(options: {
  save: (change: LibraryChange) => Promise<Library>
  show: (items: LibraryItems) => void
  onSaveError: (error: unknown) => void
}) {
  // What the panel shows, or will once Excalidraw applies `show`.
  let shown: LibraryItems = []
  // The server's library, as last heard.
  let synced: Library = { items: [], version: 0 }
  let saving = 0
  let queue = Promise.resolve()

  /** The server's library: a load, or a save's answer. */
  const receive = (library: Library) => {
    if (library.version >= synced.version) synced = library
    if (saving > 0 || sameItems(shown, synced.items)) return
    shown = synced.items
    options.show(synced.items)
  }

  return {
    receive,

    /** For `onLibraryChange`. Ignores the echo of `show`. */
    change(items: LibraryItems) {
      const change = diffLibrary(shown, items)
      shown = items
      if (change.add.length === 0 && change.remove.length === 0) return
      saving++
      queue = queue
        .then(() => options.save(change))
        .then(receive, options.onSaveError)
        .finally(() => {
          saving--
          receive(synced)
        })
    },
  }
}
