import type { SQL } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"
import { expect, test } from "vitest"
import { drawings, folders } from "@/db/schema"
import { accessibleTo, canAccess, inPrivateSpaceOf } from "./access"

const toSql = (where: SQL) => {
  const { sql, params } = new PgDialect().sqlToQuery(where)
  return { sql, params }
}

test("a row is accessible in its creator's Private space or in a shared space the member is in", () => {
  for (const table of [drawings, folders]) {
    const name = table === drawings ? "drawings" : "folders"
    expect(toSql(accessibleTo(table, "user-ada"))).toEqual({
      sql: `(("${name}"."createdBy" = $1 and "${name}"."space" = $2) or "${name}"."space" in (select "space_members"."spaceId" from "space_members" where "space_members"."userId" = $3))`,
      params: ["user-ada", "private", "user-ada"],
    })
  }
})

test("a member's Private rows are the ones they created in Private", () => {
  expect(toSql(inPrivateSpaceOf(drawings, "user-ada"))).toEqual({
    sql: `("drawings"."createdBy" = $1 and "drawings"."space" = $2)`,
    params: ["user-ada", "private"],
  })
})

test("in memory, a Private row is only its creator's and a shared row is its space's", () => {
  const privateRow = { space: "private", createdBy: "user-ada" }
  const teamRow = { space: "team", createdBy: "user-ada" }
  const orphanedTeamRow = { space: "team", createdBy: null }
  const ada = { id: "user-ada", spaces: new Set<string>() }
  const bea = { id: "user-bea", spaces: new Set(["team"]) }
  const cy = { id: "user-cy", spaces: new Set(["acme"]) }

  expect(canAccess(privateRow, ada)).toBe(true)
  expect(canAccess(privateRow, bea)).toBe(false)
  expect(canAccess(teamRow, bea)).toBe(true)
  expect(canAccess(orphanedTeamRow, bea)).toBe(true)
  // The creator of a shared row loses it when they leave the space.
  expect(canAccess(teamRow, ada)).toBe(false)
  expect(canAccess(teamRow, cy)).toBe(false)
})
