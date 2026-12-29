import { expect, test, vi } from "vitest"
import { liveFor } from "./live"
import { rooms } from "./room-registry"
import { getLiveDrawings } from "./server"

const { registry, select } = vi.hoisted(() => ({
  registry: new Map<string, ReturnType<typeof room>>(),
  select: vi.fn(() => ({
    from: () => ({
      leftJoin: () => ({
        where: () => [{ id: "team", permission: "view" }],
      }),
    }),
  })),
}))
vi.mock("@/db", () => ({ db: { select } }))
vi.mock("@/middleware/auth", () => ({ authMiddleware: {} }))
vi.mock("./room-registry", () => ({ rooms: { rooms: registry } }))
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: () => ({
      handler: (fn: (opts: unknown) => unknown) => () =>
        fn({ context: { session: { user: { id: "me" } } } }),
    }),
  }),
}))

function room(space: string | null, ...users: (string | null)[]) {
  return {
    access: space === null ? null : { space, createdBy: "me" },
    seats: new Map(
      users.map((userId, index) => [
        String(index),
        {
          userId,
          participant: { name: userId ?? "Guest", color: "red", image: null },
        },
      ]),
    ),
  }
}

const mine = room("private", null)
const solo = room("team", "me", "me")
const other = room("team", "me", "ada")
const guest = room("team", null)
const hidden = room("other", "me", "bob")

test.each([
  ["empty registry", [], 0],
  ["unloaded room", [room(null, "ada")], 0],
  ["private guest", [mine], 0],
  [
    "someone else's private room",
    [{ ...mine, access: { space: "private", createdBy: "ada" } }],
    0,
  ],
  ["empty shared room", [room("team")], 0],
  ["own shared tabs", [solo], 0],
  ["private guest and own shared tabs", [mine, solo], 0],
  ["another member", [other], 1],
  ["shared guest", [guest], 1],
  ["no membership despite a seat", [hidden], 1],
  ["mixed rooms", [mine, solo, hidden, other, guest], 1],
] as const)("%s", async (_, fixtures, reads) => {
  select.mockClear()
  registry.clear()
  for (const [index, value] of fixtures.entries())
    registry.set(String(index), value)

  const result = await getLiveDrawings()
  expect(result).toStrictEqual(
    liveFor(rooms, { id: "me", spaces: new Map([["team", "view"]]) }),
  )
  expect(select).toHaveBeenCalledTimes(reads)
})
