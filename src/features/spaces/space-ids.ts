// Space ids, free of db imports so the client can use them.

/** "private" (the creator's own space) or a shared space's id. */
export type Space = string
export const PRIVATE_SPACE = "private"
/** The shared space every member joins unless an invite says otherwise. */
export const TEAM_SPACE = "team"

export const isSharedSpace = (space: Space) => space !== PRIVATE_SPACE
