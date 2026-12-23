// The folder list behind the sidebar and the MCP tools. Kept out of server.ts
// so the MCP endpoint can share it.

import { and, asc, isNull } from "drizzle-orm"
import type { Db } from "@/db"
import { folders } from "@/db/schema"
import { folderColumns } from "@/features/drawings/list-columns"
import { type Actor, visibleTo } from "@/features/spaces/access"

/** Every untrashed folder `actor` can see, in both spaces, by name. */
export function listFolders(db: Db, actor: Actor) {
  return db
    .select(folderColumns)
    .from(folders)
    .where(and(visibleTo(folders, actor), isNull(folders.deletedAt)))
    .orderBy(asc(folders.name))
}
