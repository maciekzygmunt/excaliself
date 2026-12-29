// @vitest-environment node
import { beforeAll, beforeEach, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, spaceMembers, spaces, users } from "@/db/schema"
import { listUpdates } from "./hub"
import { notifyComments, notifyItems } from "./notify"
import {
  COMMENTS_CHANGED,
  commentsChanged,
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

test("a comment is announced only to those who can see its drawing", async () => {
  await notifyComments(db, "adas", "tab-1")
  await notifyComments(db, "acmes")
  const heard = notify.mock.calls.map(([update, audience]) => [
    update,
    audience?.to && [...audience.to].sort(),
    audience?.exceptTab,
  ])
  expect(heard).toEqual([
    [commentsChanged("adas"), ["ada"], "tab-1"],
    // Its members, viewers too, and the admin. Not Cy.
    [commentsChanged("acmes"), ["ada", "bo", demoAdmin.id].sort(), undefined],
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
