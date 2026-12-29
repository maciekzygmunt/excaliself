import { expect, test, vi } from "vitest"
import { INBOUND_FRAME_BURST } from "@/features/collab/inbound-budget"
import { listUpdates } from "@/features/list-updates/hub"
import { SIGNED_OUT_CLOSE_CODE } from "@/features/list-updates/protocol"
import { FAILED_TOKEN_LOOKUPS_PER_MINUTE } from "@/features/shares/token-rate-limit"
import { LINK_DEAD_CLOSE_CODE, LINK_DEAD_CLOSE_REASON } from "./protocol"
import type { RoomJoin } from "./room-token"

// Hand back the hooks themselves, so a test can call `upgrade` directly.
vi.mock("nitro", () => ({ defineWebSocketHandler: (hooks: unknown) => hooks }))
const { rooms } = vi.hoisted(() => ({
  rooms: { accessEpoch: 1, rooms: new Map<string, unknown>() },
}))
vi.mock("./room-registry", () => ({ rooms }))
vi.mock("@/env", () => ({ env: {} }))
const { receiveFromPeer, joinRoom, leaveRoom } = vi.hoisted(() => ({
  receiveFromPeer: vi.fn(async () => "ok"),
  joinRoom: vi.fn(async () => ({ status: "ok" })),
  leaveRoom: vi.fn(async () => {}),
}))
vi.mock("./room-session", async (original) => ({
  ...(await original()),
  receiveFromPeer,
  joinRoom,
  leaveRoom,
}))

const { defineRoomSocket } = await import("./room-socket")

type Upgrade = { upgrade(request: Request): Promise<unknown> }
type Message = {
  message(
    peer: unknown,
    message: { rawData: string; text(): string },
  ): Promise<void>
}

const socket = (join: RoomJoin, limitFailures: boolean) =>
  defineRoomSocket(async () => join, { limitFailures }) as unknown as Upgrade

const admitted: RoomJoin = {
  status: "ok",
  roomId: "drawing-1",
  identity: {
    userId: "user-1",
    sessionId: "session-1",
    displayName: "Ada",
    image: null,
    canEdit: true,
    spaces: new Map([["team", "edit"]] as const),
  },
}
const refused: RoomJoin = { status: "refused" }

// The token budget is process-wide, so each test uses an IP of its own.
const from = (ip: string) =>
  new Request("http://app.test/ws/x", {
    headers: { "x-forwarded-for": ip },
  })

const knock = async (entry: Upgrade, ip: string, times: number) => {
  for (let i = 0; i < times; i++) await entry.upgrade(from(ip))
}

test("refused by-id joins never spend the token budget", async () => {
  const ip = "203.0.113.30"
  await knock(socket(refused, false), ip, FAILED_TOKEN_LOOKUPS_PER_MINUTE * 2)

  await expect(socket(refused, true).upgrade(from(ip))).resolves.toBe(undefined)
})

test("refused token joins spend the budget, then get 429", async () => {
  const ip = "203.0.113.32"
  await knock(socket(refused, true), ip, FAILED_TOKEN_LOOKUPS_PER_MINUTE)

  await expect(socket(refused, true).upgrade(from(ip))).rejects.toMatchObject({
    status: 429,
  })
})

test("a live token still joins from an IP that spent its budget", async () => {
  const ip = "203.0.113.33"
  await knock(socket(refused, true), ip, FAILED_TOKEN_LOOKUPS_PER_MINUTE)

  await expect(socket(admitted, true).upgrade(from(ip))).resolves.toEqual(
    expect.objectContaining({ namespace: "room:drawing-1" }),
  )
})

test("a sibling-subdomain page is refused, so open closes it as a dead link", async () => {
  const sibling = new Request("http://app.test/ws/drawings/drawing-1", {
    headers: { origin: "https://evil.example", "sec-fetch-site": "same-site" },
  })
  await expect(socket(admitted, false).upgrade(sibling)).resolves.toBe(
    undefined,
  )
})

test("frames past a socket's budget are dropped unread", async () => {
  vi.useFakeTimers()
  const entry = socket(admitted, false) as unknown as Message
  const peer = {
    context: { roomId: "drawing-1", identity: admitted },
    close: vi.fn(),
  }
  const ping = '{"type":"PING","payload":{}}'

  for (let i = 0; i < INBOUND_FRAME_BURST + 5; i++)
    await entry.message(peer, { rawData: ping, text: () => ping })

  expect(receiveFromPeer).toHaveBeenCalledTimes(INBOUND_FRAME_BURST)
  expect(peer.close).not.toHaveBeenCalled()
  vi.useRealTimers()
})

const recheckedPeer = (ip: string) => ({
  request: new Request("http://app.test/ws/x?have=a.b", from(ip)),
  // No epoch matches 0, so `open` reads the access again.
  context: { roomId: "drawing-1", identity: admitted.identity, accessEpoch: 0 },
  close: vi.fn(),
})
type Open = { open(peer: unknown): Promise<void> }

// The upgrade read "edit" (or the member's spaces), then the owner switched
// the link to view, or an admin took the member out of a space.
test.each([
  ["permission", { canEdit: false }],
  ["spaces", { spaces: new Map() }],
])(
  "a socket whose %s changed during the handshake is seated under the new one",
  async (_, change) => {
    joinRoom.mockClear()
    const identity = { ...admitted.identity, ...change }
    const entry = defineRoomSocket(async () => ({ ...admitted, identity }), {
      limitFailures: true,
    }) as unknown as Open
    const peer = recheckedPeer("203.0.113.40")

    await entry.open(peer)

    expect(joinRoom.mock.calls).toEqual([
      [rooms, "drawing-1", peer, identity, undefined, "a.b"],
    ])
  },
)

test("a socket that lost access during the handshake is never seated", async () => {
  joinRoom.mockClear()
  const peer = recheckedPeer("203.0.113.44")

  await (socket(refused, false) as unknown as Open).open(peer)

  expect(joinRoom).not.toHaveBeenCalled()
  expect(peer.close).toHaveBeenCalledWith(
    LINK_DEAD_CLOSE_CODE,
    LINK_DEAD_CLOSE_REASON,
  )
})

test("a socket without a session hears that, also when it ended mid-handshake", async () => {
  const entry = socket({ status: "signin" }, false) as Upgrade & Open
  const { context } = (await entry.upgrade(from("203.0.113.46"))) as {
    context: unknown
  }
  const peers = [{ context, close: vi.fn() }, recheckedPeer("203.0.113.46")]

  for (const peer of peers) {
    await entry.open(peer)
    expect(peer.close).toHaveBeenCalledWith(SIGNED_OUT_CLOSE_CODE, "Signed out")
  }
})

test("access that changes again during the recheck is read once more", async () => {
  joinRoom.mockClear()
  const resolve = vi
    .fn(async (): Promise<RoomJoin> => refused)
    .mockImplementationOnce(async () => {
      rooms.accessEpoch++
      return admitted
    })
  const entry = defineRoomSocket(resolve, {
    limitFailures: false,
  }) as unknown as Open

  await entry.open(recheckedPeer("203.0.113.45"))

  expect(resolve).toHaveBeenCalledTimes(2)
  expect(joinRoom).not.toHaveBeenCalled()
})

test("frames and a close during the recheck wait for the seat", async () => {
  for (const mock of [receiveFromPeer, joinRoom, leaveRoom]) mock.mockClear()
  let finish = (_: RoomJoin) => {}
  const entry = defineRoomSocket(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
    { limitFailures: false },
  ) as unknown as Message & Open & { close(peer: unknown): Promise<void> }
  const peer = recheckedPeer("203.0.113.41")
  const frame = '{"type":"SCENE_UPDATE","payload":{"elements":[]}}'

  const hooks = [
    entry.open(peer),
    entry.message(peer, { rawData: frame, text: () => frame }),
    entry.close(peer),
  ]
  await new Promise((resolve) => setTimeout(resolve))
  expect(receiveFromPeer).not.toHaveBeenCalled()
  expect(leaveRoom).not.toHaveBeenCalled()

  finish(admitted)
  await Promise.all(hooks)

  const [joined, received, left] = [joinRoom, receiveFromPeer, leaveRoom].map(
    (mock) => mock.mock.invocationCallOrder[0],
  )
  expect(joined).toBeLessThan(received)
  // Otherwise the seat would outlive its socket.
  expect(joined).toBeLessThan(left)
})

test("access is read once when nobody's changed during the handshake", async () => {
  const resolve = vi.fn(async () => admitted)
  const entry = defineRoomSocket(resolve, {
    limitFailures: false,
  }) as unknown as Upgrade & { open(peer: unknown): Promise<void> }
  const request = from("203.0.113.42")
  const { context } = (await entry.upgrade(request)) as { context: unknown }
  const peer = { request, context, close: vi.fn() }

  await entry.open(peer)
  expect(resolve).toHaveBeenCalledTimes(1)

  // The same socket, had a link been stopped before it was seated.
  rooms.accessEpoch++
  await entry.open(peer)
  expect(resolve).toHaveBeenCalledTimes(2)
})

test("a change while the upgrade reads access is noticed", async () => {
  const resolve = vi
    .fn(async () => admitted)
    .mockImplementationOnce(async () => {
      rooms.accessEpoch++
      return admitted
    })
  const entry = defineRoomSocket(resolve, {
    limitFailures: false,
  }) as unknown as Upgrade & { open(peer: unknown): Promise<void> }
  const request = from("203.0.113.43")
  const { context } = (await entry.upgrade(request)) as { context: unknown }

  await entry.open({ request, context, close: vi.fn() })

  expect(resolve).toHaveBeenCalledTimes(2)
})

test("a Private room's badge is only its creator's news, even once it ended", async () => {
  const notify = vi.spyOn(listUpdates, "notify").mockImplementation(() => {})
  rooms.rooms.set("drawing-1", {
    access: { space: "private", createdBy: "ada" },
  })
  const entry = defineRoomSocket(async () => admitted, {
    limitFailures: false,
  }) as unknown as Record<"open" | "close", (peer: unknown) => Promise<void>>
  const peer = {
    request: from("203.0.113.42"),
    context: { roomId: "drawing-1", identity: admitted.identity },
    close: vi.fn(),
  }

  await entry.open(peer)
  rooms.rooms.clear()
  await entry.close(peer)

  expect(notify.mock.calls).toEqual([
    ["live", { to: ["ada"] }],
    ["live", { to: ["ada"] }],
  ])
})

test("a guest's new name refreshes the badges that show it", async () => {
  const notify = vi.spyOn(listUpdates, "notify").mockImplementation(() => {})
  const seat = { participant: { name: "Guest" } }
  rooms.rooms.set("drawing-1", {
    access: { space: "team", createdBy: "ada" },
    seats: new Map([["c1", seat]]),
  })
  const entry = defineRoomSocket(async () => admitted, {
    limitFailures: false,
  }) as unknown as Message & { open(peer: unknown): Promise<void> }
  const peer = {
    id: "c1",
    request: from("203.0.113.43"),
    context: { roomId: "drawing-1", identity: admitted.identity },
    close: vi.fn(),
  }
  await entry.open(peer)
  notify.mockClear()

  const send = () => entry.message(peer, { rawData: "{}", text: () => "{}" })
  await send()
  expect(notify).not.toHaveBeenCalled()
  receiveFromPeer.mockImplementationOnce(async () => {
    seat.participant = { name: "Quiet Otter" }
    return "ok"
  })
  await send()
  expect(notify).toHaveBeenCalledWith("live", {})
})
