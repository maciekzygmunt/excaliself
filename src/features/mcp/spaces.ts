// The Spaces an MCP client can name: Private and the shared spaces the member
// is in (an admin is in all), less any the client is not limited to. Tools take a space by id or by its name.

import type { Db } from "@/db"
import {
  PRIVATE_SPACE,
  type Space,
  spaceMembers,
  spaces,
  TEAM_SPACE,
} from "@/db/schema"
import {
  type Actor,
  canUsePrivate,
  memberOf,
  memberRowOf,
  permissionOf,
} from "@/features/spaces/access"
import type { SpacePermission } from "@/features/spaces/space-ids"

export type McpSpace = {
  id: Space
  name: string
  shared: boolean
  permission: SpacePermission
}

/** Private first, then Team, then the other shared spaces by name. */
export async function mcpSpaces(
  db: Pick<Db, "select">,
  actor: Actor,
): Promise<McpSpace[]> {
  const rows = await db
    .select({
      id: spaces.id,
      name: spaces.name,
      permission: permissionOf(actor),
    })
    .from(spaces)
    .leftJoin(spaceMembers, memberRowOf(actor))
    .where(memberOf(actor))
  const shared = rows
    .map(({ id, name, permission }) => ({
      id,
      name: name ?? "Team",
      shared: true,
      permission,
    }))
    .sort(
      (a, b) =>
        Number(b.id === TEAM_SPACE) - Number(a.id === TEAM_SPACE) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )
  if (!canUsePrivate(actor)) return shared
  return [
    { id: PRIVATE_SPACE, name: "Private", shared: false, permission: "edit" },
    ...shared,
  ]
}

/**
 * The space `input` names: an exact id first, else a name, ignoring case and
 * surrounding spaces. A space the member is not in reads as missing.
 */
export function resolveSpace(list: McpSpace[], input: string): Space {
  const byId = list.find((space) => space.id === input)
  if (byId) return byId.id
  const name = input.trim().toLowerCase()
  // "team" outside Team must not fall through to another Space named Team, nor
  // "private", which tools default to, to a shared one named Private.
  const named =
    input === TEAM_SPACE || input === PRIVATE_SPACE
      ? []
      : list.filter((space) => space.name.toLowerCase() === name)
  if (named.length === 1) return named[0].id
  if (named.length > 1) {
    throw new Error(
      `More than one Space is named ${JSON.stringify(input.trim())}: pass its id instead (${named.map((space) => space.id).join(", ")}).`,
    )
  }
  throw new Error(
    `No Space you can use has the id or name ${JSON.stringify(input)}. See list_spaces.`,
  )
}
