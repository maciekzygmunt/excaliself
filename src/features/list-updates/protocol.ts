// The lists socket's wire: plain strings that say what changed, never the
// data. The tab refetches it under its own access rule.

/** Drawings or folders. */
export const LISTS_CHANGED = "changed"
// Older tabs read the part before the first colon, and refresh both lists.
export const DRAWINGS_CHANGED = "changed:drawings"
export const FOLDERS_CHANGED = "changed:folders"
/** Only these drawings. A tab fetches their rows, and drops those it can't see. */
export const drawingsChanged = (ids: readonly string[]) =>
  `changed:drawings:${ids.join()}` as const
/** These drawings' scenes were saved. Older tabs skip it: they poll the list. */
export const drawingsEdited = (ids: readonly string[]) =>
  `edited:drawings:${ids.join()}` as const
/** More changed drawings than this refetch the whole list instead. */
export const MAX_NAMED_DRAWINGS = 50
export const TRASH_CHANGED = "trash"
/** The member's own account: their spaces, permissions, role or profile. */
export const SPACES_CHANGED = "spaces"
/** Someone joined or left a live drawing. */
export const LIVE_CHANGED = "live"
/** The team library, with its version, so a tab that has it skips it. */
export const libraryChanged = (version: number) => `library:${version}` as const
/** A member's proposed edits to one drawing. */
export const editsChanged = (drawingId: string) => `edits:${drawingId}` as const
/** Some drawing's comment threads, when the server can't tell who sees it. */
export const COMMENTS_CHANGED = "comments"
/** One drawing's comment threads. */
export const commentsChanged = (drawingId: string) =>
  `comments:${drawingId}` as const

export type ListUpdate =
  | typeof LISTS_CHANGED
  | typeof DRAWINGS_CHANGED
  | typeof FOLDERS_CHANGED
  | typeof TRASH_CHANGED
  | typeof SPACES_CHANGED
  | typeof LIVE_CHANGED
  | typeof COMMENTS_CHANGED
  | ReturnType<
      | typeof drawingsChanged
      | typeof drawingsEdited
      | typeof libraryChanged
      | typeof editsChanged
      | typeof commentsChanged
    >
export const PING = "ping"
export const PONG = "pong"

/** Sent to a socket with no session. Final: the tab stops dialing. */
export const SIGNED_OUT_CLOSE_CODE = 4401

/**
 * Names this tab to the server, so a write it already refetched after isn't
 * echoed back. Not `randomUUID`, which plain HTTP pages lack.
 */
export const TAB_ID = Math.random().toString(36).slice(2)
export const TAB_HEADER = "x-tab-id"

/** Matches `server/routes/ws/lists.ts`. */
export function listUpdatesUrl(location: {
  protocol: string
  host: string
}): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:"
  return `${scheme}//${location.host}/ws/lists?tab=${TAB_ID}`
}
