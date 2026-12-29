// @vitest-environment node
import { beforeAll, beforeEach, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, spaceMembers, spaces, users } from "@/db/schema"
import { listUpdates } from "./hub"
import {
  notifyComments,
  notifyDrawings,
  notifyEdited,
  notifyItems,
} from "./notify"
import {
  COMMENTS_CHANGED,
  commentsChanged,
  DRAWINGS_CHANGED,
  drawingsChanged,
  drawingsEdited,
  LISTS_CHANGED,
  TRASH_CHANGED,
} from "./protocol"

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(
    ["ada", "bo", "cy"].map((id) => ({
      id,
      email: `${id}@example.com`,
      name: id,
    })),
  )
  await db.insert(spaces).values({ id: "acme", name: "Acme" })
  await db.insert(spaceMembers).values([
    { spaceId: "acme", userId: "ada" },
    { spaceId: "acme", userId: "bo", permission: "view" },
  ])
  await db.insert(drawings).values([
    { id: "adas", name: "", space: "private", createdBy: "ada" },
    { id: "acmes", name: "", space: "acme", createdBy: "ada" },
  ])
}, 30_000)

const notify = vi.spyOn(listUpdates, "notify").mockImplementation(() => {})
beforeEach(() => notify.mockClear())

test("a Private item's change is only for its member", async () => {
  await notifyItems(db, drawings, "ada", ["adas"], LISTS_CHANGED, TRASH_CHANGED)
  expect(notify.mock.calls).toEqual([
    [LISTS_CHANGED, { to: ["ada"] }],
    [TRASH_CHANGED, { to: ["ada"] }],
  ])
})

test("a change that touches a shared item is for everyone", async () => {
  await notifyItems(db, drawings, "ada", ["adas", "acmes"], LISTS_CHANGED)
  expect(notify.mock.calls).toEqual([[LISTS_CHANGED, {}]])
})

const heard = () =>
  notify.mock.calls.map(([update, audience]) => [
    update,
    audience?.to && [...audience.to].sort(),
  ])

test("a drawing is named only to those who can see it", async () => {
  await notifyDrawings(db, ["adas", "acmes"])
  await notifyEdited(db, "adas")
  await notifyEdited(db, "acmes")
  const acme = ["ada", "bo", demoAdmin.id].sort()
  expect(heard()).toEqual([
    [drawingsChanged(["adas"]), ["ada"]],
    [drawingsChanged(["acmes"]), acme],
    [drawingsEdited(["adas"]), ["ada"]],
    [drawingsEdited(["acmes"]), acme],
  ])
})

test("a drawing moved to another space is also named to the members who lose it", async () => {
  await db.insert(spaces).values({ id: "beta", name: "Beta" })
  await db.insert(spaceMembers).values({ spaceId: "beta", userId: "cy" })
  await notifyDrawings(db, ["acmes"], "beta")
  expect(heard()).toEqual([
    [drawingsChanged(["acmes"]), ["ada", "bo", demoAdmin.id].sort()],
    [drawingsChanged(["acmes"]), ["cy", demoAdmin.id].sort()],
  ])
})

test("a failed viewer lookup still announces the change, without its drawing", async () => {
  vi.spyOn(console, "error").mockImplementationOnce(() => {})
  await notifyDrawings({} as Db, ["adas"])
  expect(notify.mock.calls).toEqual([[DRAWINGS_CHANGED]])
})

test("a comment is announced only to those who can see its drawing", async () => {
  await notifyComments(db, "adas", "tab-1")
  await notifyComments(db, "acmes")
  expect(heard()).toEqual([
    [commentsChanged("adas"), ["ada"]],
    // Its members, viewers too, and the admin. Not Cy.
    [commentsChanged("acmes"), ["ada", "bo", demoAdmin.id].sort()],
  ])
  expect(notify.mock.calls.map(([, audience]) => audience?.exceptTab)).toEqual([
    "tab-1",
    undefined,
  ])
})

test("a failed viewer lookup still announces the comment, without its drawing", async () => {
  vi.spyOn(console, "error").mockImplementationOnce(() => {})
  const broken = {
    select: () => {
      throw new Error("down")
    },
  } as unknown as Db
  await notifyComments(broken, "adas", "tab-1")
  expect(notify.mock.calls).toEqual([
    [COMMENTS_CHANGED, { exceptTab: "tab-1" }],
  ])
})
