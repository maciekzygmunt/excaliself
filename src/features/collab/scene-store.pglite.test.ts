// @vitest-environment node
import { eq } from "drizzle-orm"
import { expect, test } from "vitest"
import { createPreviewDb } from "@/db/preview"
import { drawings } from "@/db/schema"
import { loadRoomScene, saveRoomScene } from "./scene-store"

// Postgres text refuses U+0000, so one in a guest's text failed every flush.
test("saveRoomScene stores a text element that holds U+0000", async () => {
  const db = await createPreviewDb()
  const [drawing] = await db.select({ id: drawings.id }).from(drawings).limit(1)

  const { saveState } = await loadRoomScene(db, drawing.id)
  await saveRoomScene(
    db,
    drawing.id,
    [
      {
        id: "t1",
        type: "text",
        version: 1,
        versionNonce: 1,
        text: "hi",
        originalText: "hi\u0000 there",
      },
    ],
    saveState,
  )

  const [saved] = await db
    .select({ data: drawings.data, searchText: drawings.searchText })
    .from(drawings)
    .where(eq(drawings.id, drawing.id))
  expect(saved.searchText).toBe("hi there")
  expect(
    JSON.parse(saved.data).elements.find((e: { id: string }) => e.id === "t1")
      .originalText,
  ).toBe("hi\u0000 there")
}, 30_000)

// Once sharing stops, the owner's autosave can write before the retry does.
test("a retry keeps what was saved since the write that failed", async () => {
  const db = await createPreviewDb()
  const [drawing] = await db.select({ id: drawings.id }).from(drawings).limit(1)
  const element = (id: string, version: number) => ({
    id,
    version,
    versionNonce: 1,
  })
  const { saveState } = await loadRoomScene(db, drawing.id)
  const fromRoom = [element("moved", 2), element("unsaved", 1)]
  const down = {
    transaction: () => Promise.reject(new Error("down")),
  } as unknown as typeof db
  await expect(
    saveRoomScene(down, drawing.id, fromRoom, saveState),
  ).rejects.toThrow("down")

  await db
    .update(drawings)
    .set({
      data: JSON.stringify({
        appState: { viewBackgroundColor: "#123456" },
        elements: [element("moved", 5)],
      }),
    })
    .where(eq(drawings.id, drawing.id))
  await saveRoomScene(db, drawing.id, fromRoom, saveState)

  const stored = await loadRoomScene(db, drawing.id)
  expect(stored.saveState.envelope).toEqual({
    appState: { viewBackgroundColor: "#123456" },
  })
  expect(stored.elements).toEqual([element("moved", 5), element("unsaved", 1)])
}, 30_000)
