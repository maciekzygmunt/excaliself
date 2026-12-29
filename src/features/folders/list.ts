// The folder list behind the sidebar and the MCP tools. Kept out of server.ts
// so the MCP endpoint can share it.

import { asc } from "drizzle-orm"
import type { Db } from "@/db"
import { folders } from "@/db/schema"
import { folderColumns } from "@/features/drawings/list-columns"
import { type Actor, visibleLiveTo } from "@/features/spaces/access"

/** Every untrashed folder `actor` can see, in both spaces, by name. */
export function listFolders(db: Db, actor: Actor) {
  return db
    .select(folderColumns)
    .from(folders)
    .where(visibleLiveTo(folders, actor))
    .orderBy(asc(folders.name))
}

/** MCP needs only the path components and the Space each folder belongs to. */
export function listFolderRefs(db: Db, actor: Actor) {
  const { id, name, parentId, space } = folderColumns
  return db
    .select({ id, name, parentId, space })
    .from(folders)
    .where(visibleLiveTo(folders, actor))
    .orderBy(asc(folders.name))
}
