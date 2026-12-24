import { expect, test } from "vitest"
import type { Drawing } from "@/features/drawings/queries"
import type { Folder } from "@/features/folders/queries"
import { canDrop, findActiveItem } from "./tree"

const folder = (id: string, parentId: string | null): Folder =>
  ({ id, parentId }) as Folder
// a ⊃ b
const foldersById = new Map([
  ["a", folder("a", null)],
  ["b", folder("b", "a")],
])

test("a private item can go anywhere in Private or Team", () => {
  const item = { type: "drawing", id: "d", space: "private" } as const
  expect(canDrop(item, { type: "root", space: "private" }, foldersById)).toBe(
    true,
  )
  expect(canDrop(item, { type: "root", space: "team" }, foldersById)).toBe(true)
  expect(
    canDrop(item, { type: "folder", id: "b", space: "team" }, foldersById),
  ).toBe(true)
})

test("a Team item never comes back to Private", () => {
  for (const type of ["drawing", "folder"] as const) {
    const item = { type, id: "x", space: "team" } as const
    expect(canDrop(item, { type: "root", space: "private" }, foldersById)).toBe(
      false,
    )
    expect(
      canDrop(item, { type: "folder", id: "a", space: "private" }, foldersById),
    ).toBe(false)
    expect(canDrop(item, { type: "root", space: "team" }, foldersById)).toBe(
      true,
    )
  }
})

test("a shared item can go to another shared space", () => {
  const item = { type: "folder", id: "x", space: "team" } as const
  expect(canDrop(item, { type: "root", space: "design" }, foldersById)).toBe(
    true,
  )
  expect(
    canDrop(item, { type: "folder", id: "a", space: "design" }, foldersById),
  ).toBe(true)
})

test("a folder can't go into itself or its own subtree", () => {
  const item = { type: "folder", id: "a", space: "team" } as const
  const into = (id: string) =>
    canDrop(item, { type: "folder", id, space: "team" }, foldersById)
  expect(into("a")).toBe(false)
  expect(into("b")).toBe(false)
  // ...but b can leave a for the root
  expect(
    canDrop(
      { type: "folder", id: "b", space: "team" },
      { type: "root", space: "team" },
      foldersById,
    ),
  ).toBe(true)
})

test("the open drawing is active along its folders, even in a cycle", () => {
  const drawing = (id: string, folderId: string | null) =>
    ({ id, folderId }) as Drawing
  const drawings = [drawing("deep", "b"), drawing("loose", null)]
  const path = (id: string, folders: Folder[]) =>
    findActiveItem(id, drawings, folders)?.folderIds
  const tree = [folder("a", null), folder("b", "a"), folder("other", null)]

  expect(path("deep", tree)).toEqual(new Set(["b", "a"]))
  expect(path("loose", tree)).toEqual(new Set())
  expect(findActiveItem("missing", drawings, tree)).toBeNull()
  expect(path("deep", [folder("a", "b"), folder("b", "a")])).toEqual(
    new Set(["b", "a"]),
  )
})

test("an open folder page is active in itself and the folders above it", () => {
  const tree = [folder("a", null), folder("b", "a"), folder("other", null)]
  expect(findActiveItem("b", [], tree)).toEqual({
    type: "folder",
    id: "b",
    folderIds: new Set(["b", "a"]),
  })
})
