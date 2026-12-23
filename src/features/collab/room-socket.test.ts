import { expect, test, vi } from "vitest"
import { INBOUND_FRAME_BURST } from "@/features/collab/inbound-budget"
import { listUpdates } from "@/features/list-updates/hub"
import { FAILED_TOKEN_LOOKUPS_PER_MINUTE } from "@/features/shares/token-rate-limit"
import type { RoomJoin } from "./room-token"

// Hand back the hooks themselves, so a test can call `upgrade` directly.
vi.mock("nitro", () => ({ defineWebSocketHandler: (hooks: unknown) => hooks }))
const { registry } = vi.hoisted(() => ({
  registry: { rooms: new Map<string, unknown>() },
}))
vi.mock("./room-registry", () => ({ rooms: registry }))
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

// The upgrade read "edit" (or the member's spaces), then the owner switched
// the link to view, or an admin took the member out of a space, before the
// seat existed, so that change's rejoin missed this socket.
test.each([
  ["permission", { canEdit: false }],
  ["spaces", { spaces: new Map() }],
])(
  "a socket whose %s changed during the handshake rejoins",
  async (_, change) => {
    // The upgrade's identity is in the peer context; this is the recheck.
    const resolve = vi.fn(async () => ({
      ...admitted,
      identity: { ...admitted.identity, ...change },
    }))
    const entry = defineRoomSocket(resolve, {
      limitFailures: true,
    }) as unknown as {
      open(peer: unknown): Promise<void>
    }
    const peer = {
      request: from("203.0.113.40"),
      context: { roomId: "drawing-1", identity: admitted.identity },
      close: vi.fn(),
    }

    await entry.open(peer)

    expect(leaveRoom).toHaveBeenCalledWith(registry, "drawing-1", peer)
    expect(peer.close).toHaveBeenCalledWith(1000, "Rejoin")
  },
)

test("a frame sent before the recheck waits, so a stale seat edits nothing", async () => {
  receiveFromPeer.mockClear()
  leaveRoom.mockClear()
  let finish = (_: RoomJoin) => {}
  const entry = defineRoomSocket(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
    { limitFailures: false },
  ) as unknown as Message & { open(peer: unknown): Promise<void> }
  const peer = {
    request: from("203.0.113.41"),
    context: { roomId: "drawing-1", identity: admitted.identity },
    close: vi.fn(),
  }
  const frame = '{"type":"SCENE_UPDATE","payload":{"elements":[]}}'

  const opened = entry.open(peer)
  const received = entry.message(peer, { rawData: frame, text: () => frame })
  await new Promise((resolve) => setTimeout(resolve))
  expect(receiveFromPeer).not.toHaveBeenCalled()

  finish({
    ...admitted,
    identity: { ...admitted.identity, canEdit: false },
  })
  await Promise.all([opened, received])

  // The seat went first, so the frame finds none.
  expect(leaveRoom.mock.invocationCallOrder[0]).toBeLessThan(
    receiveFromPeer.mock.invocationCallOrder[0],
  )
})

test("a Private room's badge is only its creator's news, even once it ended", async () => {
  const notify = vi.spyOn(listUpdates, "notify").mockImplementation(() => {})
  registry.rooms.set("drawing-1", {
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
  registry.rooms.clear()
  await entry.close(peer)

  expect(notify.mock.calls).toEqual([
    ["live", { to: ["ada"] }],
    ["live", { to: ["ada"] }],
  ])
})

test("a guest's new name refreshes the badges that show it", async () => {
  const notify = vi.spyOn(listUpdates, "notify").mockImplementation(() => {})
  const seat = { participant: { name: "Guest" } }
  registry.rooms.set("drawing-1", {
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
