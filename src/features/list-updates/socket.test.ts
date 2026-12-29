import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { auth } from "@/lib/auth"
import {
  SERVER_RESTART_CLOSE_CODE,
  SERVER_RESTART_CLOSE_REASON,
} from "@/lib/socket/shutdown"
import { listUpdates, QUIET_MS, REPLAY_MS } from "./hub"
import {
  commentsChanged,
  DRAWINGS_CHANGED,
  LISTS_CHANGED,
  PING,
  PONG,
  SIGNED_OUT_CLOSE_CODE,
  SPACES_CHANGED,
  TRASH_CHANGED,
} from "./protocol"

// Hand back the hooks themselves, so a test can drive them directly.
vi.mock("nitro", () => ({ defineWebSocketHandler: (hooks: unknown) => hooks }))
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }))
vi.mock("@/env", () => ({ env: {} }))

const { listsSocket } = await import("./socket")

type Hooks = {
  upgrade(request: Request): Promise<{ context: object } | undefined>
  open(peer: FakePeer): void
  message(peer: FakePeer, message: { text(): string }): void
  close(peer: FakePeer): void
}
const hooks = listsSocket as unknown as Hooks

type FakePeer = ReturnType<typeof fakePeer>
const fakePeer = (context: object = {}) => ({
  context: { ...context },
  send: vi.fn(),
  close: vi.fn(),
})

/** Runs the handshake the way crossws does: upgrade's context lands on the peer. */
async function connect(
  session: { user: { id: string }; session: { id: string } } | null,
  headers: HeadersInit = {},
  search = "",
) {
  vi.mocked(auth.api.getSession).mockResolvedValue(session as never)
  const accepted = await hooks.upgrade(
    new Request(`http://app.test/ws/lists${search}`, { headers }),
  )
  const peer = fakePeer(accepted?.context)
  hooks.open(peer)
  return peer
}

const ada = { user: { id: "ada" }, session: { id: "s1" } }

const settle = () => vi.advanceTimersByTime(QUIET_MS)

// Each test starts after the last one's replay, so it hears only its own.
let now = Date.now()
beforeEach(() => {
  vi.clearAllMocks()
  now += REPLAY_MS * 2
  vi.useFakeTimers({ now })
})
afterEach(() => vi.useRealTimers())

test("a socket with no session is closed for good and hears nothing", async () => {
  const peer = await connect(null)
  listUpdates.notify(LISTS_CHANGED)
  settle()

  expect(peer.close).toHaveBeenCalledWith(SIGNED_OUT_CLOSE_CODE, "Signed out")
  expect(peer.send).not.toHaveBeenCalled()
})

test("a member's socket from a sibling subdomain is closed as signed out", async () => {
  const peer = await connect(ada, {
    origin: "https://evil.example",
    "sec-fetch-site": "same-site",
  })
  expect(peer.close).toHaveBeenCalledWith(SIGNED_OUT_CLOSE_CODE, "Signed out")
})

test("a member's socket hears their changes until it closes", async () => {
  const peer = await connect(ada, {}, "?tab=tab-1")

  listUpdates.notify(LISTS_CHANGED, { to: ["ada"] })
  listUpdates.notify(TRASH_CHANGED, { to: ["bob"] })
  listUpdates.notify(SPACES_CHANGED, { exceptTab: "tab-1" })
  settle()
  expect(peer.send.mock.calls).toEqual([[LISTS_CHANGED]])

  hooks.close(peer)
  listUpdates.notify(LISTS_CHANGED)
  settle()
  expect(peer.send).toHaveBeenCalledOnce()
})

test("a tab from before the update gets the kinds it knows", async () => {
  const peer = await connect(ada)
  listUpdates.notify(commentsChanged("d1"))
  listUpdates.notify(TRASH_CHANGED)
  settle()
  expect(peer.send.mock.calls).toEqual([["comments"], [LISTS_CHANGED]])
})

test("drawing changes echo to the sender and stay compatible with older tabs", async () => {
  const legacy = await connect(ada)
  const sender = await connect(ada, {}, "?tab=tab-1")
  listUpdates.notify(DRAWINGS_CHANGED, { to: ["ada"] })
  settle()

  expect(legacy.send.mock.calls).toEqual([[LISTS_CHANGED]])
  expect(sender.send.mock.calls).toEqual([["changed:drawings"]])
  expect(sender.send.mock.calls[0][0].split(":")[0]).toBe(LISTS_CHANGED)
  hooks.close(legacy)
  hooks.close(sender)
})

test("a session that ends during the handshake never joins", async () => {
  vi.mocked(auth.api.getSession).mockResolvedValue(ada as never)
  const accepted = await hooks.upgrade(
    new Request("http://app.test/ws/lists?tab=tab-1"),
  )
  listUpdates.hangUp(({ sessionId }) => sessionId === "s1")
  const peer = fakePeer(accepted?.context)
  hooks.open(peer)
  listUpdates.notify(LISTS_CHANGED)
  settle()

  // Not final: the redial checks the session again.
  expect(peer.close).toHaveBeenCalledWith(
    SERVER_RESTART_CLOSE_CODE,
    expect.any(String),
  )
  expect(peer.send).not.toHaveBeenCalled()
})

test("a ping gets a pong", async () => {
  const peer = await connect(ada)
  hooks.message(peer, { text: () => PING })
  expect(peer.send).toHaveBeenCalledWith(PONG)
  hooks.close(peer)
})

test("a stopping server hangs up every member's socket", async () => {
  const peer = await connect(ada)
  listUpdates.closeAll()
  expect(peer.close).toHaveBeenCalledWith(
    SERVER_RESTART_CLOSE_CODE,
    SERVER_RESTART_CLOSE_REASON,
  )
  hooks.close(peer)
})
