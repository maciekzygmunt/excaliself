import { expect, test } from "vitest"
import {
  collectFolderSubtreeIds,
  findNearestLiveAncestorId,
  folderPaths,
} from "./subtree"

const folder = (id: string, parentId: string | null = null) => ({
  id,
  parentId,
})

const trashable = (
  id: string,
  parentId: string | null = null,
  deletedAt: Date | null = null,
) => ({ id, parentId, deletedAt })

const nearestLive = (
  folders: ReturnType<typeof trashable>[],
  startId: string,
) => findNearestLiveAncestorId(new Map(folders.map((f) => [f.id, f])), startId)

const TRASHED = new Date("2026-07-01T00:00:00Z")

test("collects the root and all nested descendants", () => {
  const folders = [
    folder("a"),
    folder("b", "a"),
    folder("c", "b"),
    folder("d", "a"),
    folder("other"),
    folder("other-child", "other"),
  ]
  expect(collectFolderSubtreeIds(folders, "a")).toEqual(
    new Set(["a", "b", "c", "d"]),
  )
})

test("a leaf folder is just itself", () => {
  const folders = [folder("a"), folder("b", "a")]
  expect(collectFolderSubtreeIds(folders, "b")).toEqual(new Set(["b"]))
})

test("the root id is included even when unknown to the list", () => {
  expect(collectFolderSubtreeIds([], "ghost")).toEqual(new Set(["ghost"]))
})

test("a live folder is its own nearest live ancestor", () => {
  const folders = [trashable("a"), trashable("b", "a")]
  expect(nearestLive(folders, "b")).toBe("b")
})

test("a trashed folder resolves to its first live ancestor", () => {
  const folders = [
    trashable("a"),
    trashable("b", "a", TRASHED),
    trashable("c", "b", TRASHED),
  ]
  expect(nearestLive(folders, "c")).toBe("a")
})

test("a fully trashed chain lands at root", () => {
  const folders = [trashable("a", null, TRASHED), trashable("b", "a", TRASHED)]
  expect(nearestLive(folders, "b")).toBeNull()
})

test("a missing folder lands at root — restore never invents parents", () => {
  expect(nearestLive([], "ghost")).toBeNull()
})

test("a chain that dead-ends in a missing row lands at root", () => {
  const folders = [trashable("b", "gone", TRASHED)]
  expect(nearestLive(folders, "b")).toBeNull()
})

test("a parentId cycle terminates at root instead of looping", () => {
  const folders = [trashable("a", "b", TRASHED), trashable("b", "a", TRASHED)]
  expect(nearestLive(folders, "a")).toBeNull()
})

test("folderPaths joins names from the root; a hidden parent starts a path", () => {
  const paths = folderPaths([
    { id: "a", parentId: null, name: "Work" },
    { id: "b", parentId: "a", name: "Q3" },
    { id: "c", parentId: "trashed", name: "Notes" },
  ])
  expect(paths.get("b")).toBe("Work / Q3")
  expect(paths.get("c")).toBe("Notes")
})

test("folderPaths ends a cycle instead of looping", () => {
  const paths = folderPaths([
    { id: "a", name: "A", parentId: "b" },
    { id: "b", name: "B", parentId: "a" },
  ])
  expect(paths.get("b")).toBe("A / B")
})
