// Space ids, free of db imports so the client can use them.

/** "private" (the creator's own space) or a shared space's id. */
export type Space = string
export const PRIVATE_SPACE = "private"
/** The shared space every member joins unless an invite says otherwise. */
export const TEAM_SPACE = "team"

export const isSharedSpace = (space: Space) => space !== PRIVATE_SPACE

/** The icons an admin can give a shared space, in picker order. */
export const SPACE_ICONS = [
  "users",
  "building",
  "briefcase",
  "rocket",
  "palette",
  "pen",
  "code",
  "flask",
  "lightbulb",
  "target",
  "megaphone",
  "chart",
  "book",
  "camera",
  "music",
  "heart",
  "globe",
  "home",
  "star",
  "zap",
] as const
export type SpaceIcon = (typeof SPACE_ICONS)[number]
