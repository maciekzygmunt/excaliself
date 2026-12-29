// @vitest-environment node
import { drizzle } from "drizzle-orm/node-postgres"
import { Client } from "pg"
import { expect, test } from "vitest"
import type { Db } from "@/db"
import * as schema from "@/db/schema"
import { insertDrawing } from "./create"
import { importDrawing, sceneContentSchema } from "./scene-import"

// Let Drizzle issue the actual Postgres commands, including transaction control.
// The member can edit Team and the target folder belongs to Team.
function recordQueries() {
  const commands: string[] = []
  const client = Object.assign(new Client(), {
    async query({ text }: { text: string }) {
      const locksTree = text.includes("pg_advisory_xact_lock_shared")
      commands.push(locksTree ? "select lock" : text.split(" ")[0])
      if (locksTree) return { rows: [["team", null]] }
      if (text.includes('from "folders"')) return { rows: [["team"]] }
      if (text.includes('from "spaces"')) return { rows: [["edit"]] }
      return { rows: [] }
    },
  })
  return { db: drizzle(client, { schema }), commands }
}

const empty = sceneContentSchema.parse({ elements: [] })

for (const action of ["create", "import"]) {
  const write = (
    db: Db,
    space: string,
    folderId: string | null,
    spaceIds: string[] | null = null,
  ) => {
    const actor = { id: "ada", spaceIds }
    const input = { name: "New", space, folderId }
    return action === "create"
      ? insertDrawing(db, actor, { ...input, elements: [] })
      : importDrawing(db, actor, { ...input, lastModified: 0, content: empty })
  }

  test(`${action} at the top of Private needs only the insert`, async () => {
    const { db, commands } = recordQueries()
    expect((await write(db, "private", null)).space).toBe("private")
    expect(commands).toEqual(["insert"])
  })

  test(`${action} checks client scope before writing to Private`, async () => {
    const { db, commands } = recordQueries()
    await expect(write(db, "private", null, ["team"])).rejects.toThrow(
      "Space not found",
    )
    expect(commands).toEqual([])
  })

  test.each([
    ["team", null],
    ["private", "team-folder"],
  ])(
    `${action} in %s with folder %s keeps the placement transaction`,
    async (space, folderId) => {
      const { db, commands } = recordQueries()
      expect((await write(db, space, folderId)).space).toBe("team")
      expect(commands).toEqual([
        "begin",
        "select lock",
        "select",
        "insert",
        "commit",
      ])
    },
  )
}

test("a Private import writes the drawing and its image together", async () => {
  const { db, commands } = recordQueries()
  await importDrawing(db, "ada", {
    name: "New",
    space: "private",
    folderId: null,
    lastModified: 0,
    content: sceneContentSchema.parse({
      elements: [{ type: "image", fileId: "img" }],
      files: { img: { dataURL: "data:image/png;base64,cG5n" } },
    }),
  })
  expect(commands).toEqual(["begin", "insert", "insert", "commit"])
})
