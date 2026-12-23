// Moves across spaces with their live Rooms: the engine's transaction, then
// each moved drawing's open Room takes the new space and sends seats outside
// it to rejoin. The server functions and MCP move through here.

import type { Db } from "@/db"
import { PRIVATE_SPACE } from "@/db/schema"
import { rooms } from "@/features/collab/room-registry"
import { moveRoomToSpace } from "@/features/collab/room-session"
import type { Actor } from "./access"
import {
  type MoveItem,
  moveDrawingsToSpace,
  moveToSpace,
} from "./move-to-space"

const moveRooms = (drawingIds: string[], space: string) =>
  Promise.all(drawingIds.map((id) => moveRoomToSpace(rooms, id, space)))

/** {@link moveToSpace}, then the Rooms. Returns the moved drawing ids. */
export async function moveItemToSpace(
  db: Db,
  actor: Actor,
  item: MoveItem,
  space: string,
  targetFolderId: string | null,
  sourceSpace: string = PRIVATE_SPACE,
): Promise<string[]> {
  const drawingIds = await moveToSpace(
    db,
    actor,
    item,
    space,
    targetFolderId,
    sourceSpace,
  )
  await moveRooms(drawingIds, space)
  return drawingIds
}

/** {@link moveDrawingsToSpace}, then the Rooms. */
export async function moveDrawingsToSpaceLive(
  db: Db,
  actor: Actor,
  ids: string[],
  space: string,
  sourceSpace: string = PRIVATE_SPACE,
): Promise<void> {
  await moveDrawingsToSpace(db, actor, ids, space, sourceSpace)
  await moveRooms(ids, space)
}
