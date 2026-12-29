import { eq } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawingFiles, drawings } from "@/db/schema"
import { writeDrawingScene } from "./scene-write"

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(drawings).values(
    ["empty", "solo", "other", "rollback"].map((id) => ({
      id,
      name: id,
      createdBy: demoAdmin.id,
    })),
  )
}, 30_000)

const image = (fileId: string) => ({
  fileId,
  dataUrl: "data:image/png;base64,QUJDRA==",
})
const save = (
  id: string,
  ids: string[],
  uploads: string[],
  keepFileIds: string[] = [],
) =>
  writeDrawingScene(
    db,
    demoAdmin.id,
    {
      id,
      data: JSON.stringify({
        elements: ids.map((fileId) => ({ type: "image", fileId })),
      }),
      files: uploads.map(image),
      keepFileIds,
    },
    1024,
  )

const stored = async (id: string) =>
  (
    await db
      .select({ id: drawingFiles.fileId })
      .from(drawingFiles)
      .where(eq(drawingFiles.drawingId, id))
      .orderBy(drawingFiles.fileId)
  ).map((row) => row.id)

const drawing = async (id: string) =>
  (await db.select().from(drawings).where(eq(drawings.id, id)))[0]

test("a drawing with no files still saves its scene", async () => {
  expect(await save("empty", ["unavailable"], [])).toMatchObject({
    status: "saved",
    missingFileIds: ["unavailable"],
  })
  expect(JSON.parse((await drawing("empty")).data).elements).toEqual([
    { type: "image", fileId: "unavailable" },
  ])
})

test("reconciliation keeps live and undo images and ignores other drawings", async () => {
  await save("other", ["lost"], ["lost"])
  const ids = ["live", "undo", "drop"]
  expect(await save("solo", ids, ids)).toMatchObject({
    status: "saved",
    missingFileIds: [],
  })
  expect(await save("solo", ["live", "lost"], [], ["undo"])).toMatchObject({
    status: "saved",
    missingFileIds: ["lost"],
  })
  expect(await stored("solo")).toEqual(["live", "undo"])
  expect(await stored("other")).toEqual(["lost"])
})

test("a failed file insert rolls back both the scene and file removal", async () => {
  const id = "rollback"
  await save(id, ["original"], ["original"])
  const before = await drawing(id)
  // Duplicate file ids violate the per-drawing unique index.
  await expect(save(id, ["new"], ["new", "new"])).rejects.toThrow()
  expect(await drawing(id)).toEqual(before)
  expect(await stored(id)).toEqual(["original"])
})
