// Pure share-link access rule, free of db/session imports for unit tests.

export type ShareAudience = "members" | "anyone"

/** What a link's visitors may do. The drawing's own members always edit. */
export type SharePermission = "edit" | "view"

/** The one audience check, so the sign-in gate and guest eviction agree. */
export const admitsGuests = (audience: ShareAudience) => audience === "anyone"

export type ShareAccess =
  | "ok"
  | "signin"
  /** One value for every failure, so nothing leaks if the drawing exists. */
  | "dead"

/**
 * Who opens a link: no session, a Team member, or a member who is only in
 * other spaces. A "members" link admits Team members only.
 */
export type ShareViewer = "anonymous" | "team" | "other"

export function resolveShareAccess(input: {
  share: { audience: ShareAudience; drawing: { deletedAt: Date | null } } | null
  viewer: ShareViewer
}): ShareAccess {
  const { share, viewer } = input
  if (!share || share.drawing.deletedAt !== null) return "dead"
  if (admitsGuests(share.audience)) return "ok"
  if (viewer === "anonymous") return "signin"
  return viewer === "team" ? "ok" : "dead"
}
