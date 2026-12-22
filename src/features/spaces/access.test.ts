import type { SQL } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"
import { expect, test } from "vitest"
import { drawings } from "@/db/schema"
import { canEdit, canSee, inPrivateSpaceOf } from "./access"

const toSql = (where: SQL) => {
  const { sql, params } = new PgDialect().sqlToQuery(where)
  return { sql, params }
}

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
  const ada = { id: "user-ada", spaces: new Map() }
  const bea = { id: "user-bea", spaces: new Map([["team", "edit"]] as const) }
  const cy = { id: "user-cy", spaces: new Map([["acme", "edit"]] as const) }

  expect(canSee(privateRow, ada)).toBe(true)
  expect(canSee(privateRow, bea)).toBe(false)
  expect(canSee(teamRow, bea)).toBe(true)
  expect(canSee(orphanedTeamRow, bea)).toBe(true)
  // The creator of a shared row loses it when they leave the space.
  expect(canSee(teamRow, ada)).toBe(false)
  expect(canSee(teamRow, cy)).toBe(false)
})

test("in memory, a view-only member sees a shared row but can't edit it", () => {
  const teamRow = { space: "team", createdBy: "user-ada" }
  const ada = { id: "user-ada", spaces: new Map([["team", "view"]] as const) }

  expect(canSee(teamRow, ada)).toBe(true)
  // Having made it gives no extra rights.
  expect(canEdit(teamRow, ada)).toBe(false)
  expect(canEdit({ space: "private", createdBy: "user-ada" }, ada)).toBe(true)
})
