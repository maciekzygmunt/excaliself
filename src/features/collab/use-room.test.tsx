/**
 * The scene half of `useRoom`, driven against a fake socket and a fake
 * Excalidraw API. The reconcile rule itself is covered in `reconcile.test.ts`
 * and what-to-send in `scene-sync.test.ts`; what is checked here is the
 * plumbing between them and the socket — the ordering that decides whether a
 * remote edit is echoed back or a local one is dropped on the floor.
 */

import type { AppState, Collaborator } from "@excalidraw/excalidraw/types"
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { SIGNED_OUT_CLOSE_CODE } from "@/features/list-updates/protocol"
import { RECONNECT_MAX_DELAY_MS } from "@/lib/socket/backoff"
import {
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
} from "@/lib/socket/heartbeat"
import { ACTIVE_MS, INPUT_EVENTS } from "./activity"
import { SLOW_ACK_MS } from "./delivery"
import { PARTICIPANT_COLORS } from "./identity"
import { SLOW_MERGES } from "./incoming"
import type { SceneElement, ServerMessage } from "./protocol"
import {
  DRAWING_TRASHED_CLOSE_CODE,
  LINK_DEAD_CLOSE_CODE,
  ROOM_FULL_CLOSE_CODE,
  SCENE_UNREADABLE_CLOSE_CODE,
} from "./protocol"
import {
  orderByFractionalIndex,
  reconcileElements,
  shouldDiscardRemoteElement,
} from "./reconcile"
import {
  createRoomRegistry,
  joinRoom,
  leaveRoom,
  type RoomPeer,
  receiveFromPeer,
  roomElements,
} from "./room-session"
import { roomPathForToken } from "./room-url"
import { SYNC_FULL_SCENE_INTERVAL_MS } from "./scene-sync"
import { CURSOR_INTERVAL_MS } from "./throttle"
import type { ConnectionStatus } from "./use-room"
import { CHECK_TIMEOUT_MS, useRoom } from "./use-room"

// `@excalidraw/excalidraw` can't be loaded outside the browser build — the
// same thing that forced the server-side port of the merge rule (ADR 0001).
// The mock hands `reconcileElements` to that port, which is the identical
// rule, so what these tests lose is only the type-branding upstream adds.
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never" },
  // Upstream's renumbering, restated: an element below the one before it gets
  // another layer, which is an edit.
  restoreElements: (elements: SceneElement[]) =>
    elements.map((el, i) =>
      i > 0 && String(el.index) < String(elements[i - 1].index)
        ? { ...el, index: `${elements[i - 1].index}V`, version: el.version + 1 }
        : el,
    ),
  reconcileElements: (
    local: SceneElement[],
    remote: SceneElement[],
    appState: Record<string, never>,
  ) => reconcileElements(local, remote, appState),
  // Upstream's version bump, restated: it is what turns an image's storage
  // outcome into an ordinary delta the room picks up.
  newElementWith: (element: SceneElement, updates: Partial<SceneElement>) => ({
    ...element,
    ...updates,
    version: element.version + 1,
    versionNonce: element.versionNonce + 1,
  }),
}))

const TOKEN = "share-token"

let sockets: FakeSocket[] = []

/** Enough of a WebSocket for the hook: state, sends, and inbound frames. */
class FakeSocket {
  static readonly OPEN = 1
  readonly sent: string[] = []
  readyState = 0
  bufferedAmount = 0
  private listeners = new Map<string, Set<(event: unknown) => void>>()

  constructor(readonly url: string) {
    sockets.push(this)
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    const set = this.listeners.get(type) ?? new Set()
    set.add(listener)
    this.listeners.set(type, set)
  }
  removeEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.get(type)?.delete(listener)
  }
  send(data: string) {
    this.sent.push(data)
  }
  /**
   * Both halves of a real close: the state flips and the event fires. The
   * hook's reconnect hangs off that event, so a `close()` that only set the
   * state would let every retry test pass without a retry happening.
   */
  close(code = 1005, reason = "") {
    if (this.readyState === 3) return
    this.readyState = 3
    this.emit("close", { code, reason })
  }

  /**
   * Deliver a close event whatever the state already says. Stands for the
   * one thing a guarded `close()` cannot model: a real close event is
   * asynchronous, so it can arrive after the effect that opened the socket
   * has torn down and a replacement has already joined.
   */
  emitClose(code = 1006) {
    this.readyState = 3
    this.emit("close", { code })
  }

  private emit(type: string, event: unknown) {
    for (const listener of [...(this.listeners.get(type) ?? [])])
      listener(event)
  }
  open() {
    this.readyState = FakeSocket.OPEN
    this.emit("open", {})
  }
  receive(message: ServerMessage) {
    this.emit("message", { data: JSON.stringify(message) })
  }

  /** Every SCENE_UPDATE this tab has put on the wire, payload only. */
  get scenesSent() {
    return this.sent
      .map((raw) => JSON.parse(raw))
      .filter((message) => message.type === "SCENE_UPDATE")
      .map((message) => message.payload.elements as SceneElement[])
  }

  /** The Room took in every scene frame sent so far. */
  acknowledge() {
    for (const message of this.sent.map((raw) => JSON.parse(raw)))
      if (message.type === "SCENE_UPDATE")
        this.receive({
          type: "SCENE_ACK",
          payload: { seq: message.payload.seq },
        })
  }

  /** The cursors this tab has put on the wire, payload only. */
  get cursorsSent() {
    return this.sent
      .map((raw) => JSON.parse(raw))
      .filter((message) => message.type === "MOUSE_LOCATION")
      .map((message) => message.payload)
  }

  get typesSent() {
    return this.sent.map((raw) => JSON.parse(raw).type as string)
  }
}

function element(
  id: string,
  version: number,
  extra: Partial<SceneElement> = {},
): SceneElement {
  return {
    id,
    type: "rectangle",
    version,
    versionNonce: 1,
    index: "a0",
    isDeleted: false,
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    ...extra,
  }
}

/** One image element, in the shape the file half reads it. */
function image(
  id: string,
  version: number,
  fileId: string,
  status: "pending" | "saved" | "error" = "pending",
): SceneElement {
  return element(id, version, { type: "image", fileId, status })
}

type FakeFiles = Record<string, { id: string; dataURL: string }>

/**
 * A stand-in for Excalidraw: it holds a scene and its files, hands both back,
 * and — like the real `updateScene` — calls `onChange` synchronously when a
 * scene lands.
 */
function fakeExcalidraw(initial: SceneElement[] = [], files: FakeFiles = {}) {
  let scene = initial
  const api = {
    scene: () => scene,
    /** Excalidraw commits a local edit before it calls `onChange`. */
    setScene: (elements: SceneElement[]) => {
      scene = elements
    },
    files,
    onChange: (_elements: readonly SceneElement[]) => {},
    getSceneElementsIncludingDeleted: () => scene,
    selectedElementIds: {} as Record<string, true>,
    appState: {} as { [K in keyof AppState]?: unknown },
    getAppState: () => ({
      ...api.appState,
      collaborators: new Map(),
      selectedElementIds: api.selectedElementIds,
    }),
    getFiles: () => api.files,
    addFiles: vi.fn((added: { id: string; dataURL: string }[]) => {
      for (const file of added) api.files[file.id] = file
    }),
    updateScene: vi.fn(
      (data: {
        elements?: SceneElement[]
        captureUpdate?: string
        collaborators?: Map<string, Collaborator>
      }) => {
        if (!data.elements) return
        scene = data.elements
        api.onChange(scene)
      },
    ),
    // Follow mode subscribes on mount (spec §1.3). Nothing here drives it,
    // but the real API always has it, so the stand-in must too.
    onUserFollow: () => () => {},
    /** Replayed to whoever subscribes late, as the real event bus does. */
    loaded: true,
    onLoaded: () => {},
    onEvent: (_name: "editor:initialize", callback: () => void) => {
      api.onLoaded = callback
      if (api.loaded) callback()
      return () => {}
    },
  }
  return api
}

function renderRoom(
  api: ReturnType<typeof fakeExcalidraw>,
  storedFileIds: readonly string[] = [],
  waitsForSeat = false,
) {
  let onChange:
    | ((
        elements: readonly SceneElement[],
        appState: unknown,
        files: FakeFiles,
      ) => void)
    | null = null
  let status: ConnectionStatus = "connecting"
  let flushUploads: () => Promise<void> = async () => {}
  let room!: ReturnType<typeof useRoom>
  const onRoomFull = vi.fn()
  const onLinkDead = vi.fn()
  const onSceneUnreadable = vi.fn()
  function Harness({ token }: { token: string }) {
    room = useRoom({
      room: roomPathForToken(token),
      source: roomPathForToken(TOKEN),
      name: "Ada",
      // The hook only ever reaches for the handful of methods above.
      excalidrawAPI: api as never,
      onRoomFull: waitsForSeat ? undefined : onRoomFull,
      onLinkDead,
      onSceneUnreadable,
      storedFileIds,
      openedWith,
    })
    onChange = room.onChange as never
    status = room.connectionStatus
    flushUploads = room.flushUploads
    return null
  }
  const openedWith = api.getSceneElementsIncludingDeleted() as never
  const { rerender } = render(<Harness token={TOKEN} />)
  // Wire the fake's updateScene back into the hook, the way Excalidraw does.
  api.onChange = (elements) => onChange?.(elements, null, api.files)
  const socket = sockets[sockets.length - 1]
  act(() => socket.open())
  return {
    socket,
    /** Navigating from one share link to another, component still mounted. */
    retoken: (next: string) => act(() => rerender(<Harness token={next} />)),
    onRoomFull,
    onLinkDead,
    onSceneUnreadable,
    status: () => status,
    flushUploads: () => flushUploads(),
    isUnsaved: () => room.isUnsaved(),
    flushScene: () => room.flushScene(),
    /** One cursor move, past the throttle. */
    movePointer: () => {
      vi.advanceTimersByTime(CURSOR_INTERVAL_MS)
      room.onPointerUpdate({
        pointer: { x: 1, y: 2, tool: "pointer" },
        button: "up",
      })
    },
    showsUnsaved: () => room.unsaved,
    shutOut: () => room.shutOut,
    lostSession: () => room.lostSession,
    /** The socket the hook is on now — a reconnect makes a new one. */
    latest: () => sockets[sockets.length - 1],
    // The canvas commits the edit before it announces it — which is what
    // makes an edit survive a disconnect the hook heard nothing about.
    change: (elements: SceneElement[], files: FakeFiles = api.files) => {
      api.setScene(elements)
      act(() => onChange?.(elements, null, files))
    },
  }
}

/** Let every scheduled retry fire, whatever the jitter drew. */
const waitOutBackoff = () =>
  act(() => {
    vi.advanceTimersByTime(RECONNECT_MAX_DELAY_MS)
  })

beforeEach(() => {
  sockets = []
  vi.useFakeTimers()
  vi.stubGlobal("WebSocket", FakeSocket)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test("SCENE_INIT is applied to the canvas, and never re-enters local undo", () => {
  const api = fakeExcalidraw()
  const { socket } = renderRoom(api)

  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("rect", 3)] },
    }),
  )

  const [update] = api.updateScene.mock.calls.at(-1) ?? []
  expect(update?.elements?.map((e: SceneElement) => e.id)).toEqual(["rect"])
  expect(update?.captureUpdate).toBe("never")
})

test("what the room sent is not echoed straight back at it", () => {
  const api = fakeExcalidraw()
  const { socket } = renderRoom(api)

  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("rect", 3)] },
    }),
  )

  // updateScene re-triggers onChange synchronously; nothing may go out from it.
  expect(socket.scenesSent).toEqual([])
})

test("a local edit is broadcast, and only the element that changed", () => {
  const api = fakeExcalidraw()
  const { socket, change } = renderRoom(api)
  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("a", 1), element("b", 1)] },
    }),
  )

  change([element("a", 2), element("b", 1)])

  expect(socket.scenesSent.map((els) => els.map((e) => e.id))).toEqual([["a"]])
})

test("an edit made before SCENE_INIT lands still reaches the room", () => {
  // The socket opens before the room's scene read finishes, so this tab can
  // be drawn on in between. Those elements must not be silently swallowed.
  const api = fakeExcalidraw([element("drawn-early", 1, { index: "a2" })])
  const { socket, change } = renderRoom(api)

  change([element("drawn-early", 1, { index: "a2" })])
  expect(socket.scenesSent).toEqual([])

  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("from-room", 5, { index: "a1" })] },
    }),
  )

  // The catch-up carries what the room had never seen — and nothing else.
  expect(socket.scenesSent.map((els) => els.map((e) => e.id))).toEqual([
    ["drawn-early"],
  ])
})

test("nothing is sent while the socket is closed", () => {
  const api = fakeExcalidraw()
  const { socket, change } = renderRoom(api)
  act(() => socket.receive({ type: "SCENE_INIT", payload: { elements: [] } }))
  socket.readyState = 3

  change([element("a", 1)])

  expect(socket.scenesSent).toEqual([])
})

// --- reconnect, heartbeat, and the closes that end the loop --------------

/** The one frame that says "the room accepted this socket". */
const joined = (): ServerMessage => ({
  type: "ROOM_JOINED",
  payload: { connectionId: "self", participants: [], canEdit: true },
})

test("a dropped socket is dialed again, and again", () => {
  const { socket, latest } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))

  act(() => socket.close(1006))
  waitOutBackoff()
  expect(sockets).toHaveLength(2)

  act(() => latest().close(1006))
  waitOutBackoff()
  expect(sockets).toHaveLength(3)
})

test("a disconnected tab says so, and stops once it is back in the room", () => {
  const { socket, status, latest } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))
  expect(status()).toBe("connected")

  act(() => socket.close(1006))
  expect(status()).toBe("reconnecting")

  waitOutBackoff()
  act(() => latest().open())
  // The socket is open but the room has not answered yet — still reconnecting.
  expect(status()).toBe("reconnecting")
  act(() => latest().receive(joined()))
  expect(status()).toBe("connected")
})

test("the first dial is not called a reconnection", () => {
  // The page is already showing its own loader; a second indicator saying
  // the same thing would read as a fault.
  const { status } = renderRoom(fakeExcalidraw())
  expect(status()).toBe("connecting")
})

test("work done while disconnected reaches the room on rejoin", () => {
  const api = fakeExcalidraw()
  const { socket, change, latest } = renderRoom(api)
  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("from-room", 1)] },
    }),
  )

  act(() => socket.close(1006))
  // The canvas is still live: this is the edit made during the outage.
  change([element("from-room", 1), element("drawn-offline", 1)])

  waitOutBackoff()
  const next = latest()
  act(() => next.open())
  act(() =>
    next.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("from-room", 1)] },
    }),
  )

  expect(next.scenesSent.map((els) => els.map((e) => e.id))).toEqual([
    ["drawn-offline"],
  ])
})

test("a restarted server is re-told everything, not just the newest edits", () => {
  // The room flushes on an interval, so a crash loses the tail of a session.
  // The reconnect's catch-up is the only thing that puts it back, and it can
  // only do that if the previous socket's "the room has seen this" is gone.
  const api = fakeExcalidraw()
  const { socket, change, latest } = renderRoom(api)
  act(() => socket.receive({ type: "SCENE_INIT", payload: { elements: [] } }))
  change([element("drawn-before-crash", 1)])
  expect(socket.scenesSent.map((els) => els.map((e) => e.id))).toEqual([
    ["drawn-before-crash"],
  ])

  act(() => socket.close(1006))
  waitOutBackoff()
  const next = latest()
  act(() => next.open())
  // The restarted room came back without that element.
  act(() => next.receive({ type: "SCENE_INIT", payload: { elements: [] } }))

  expect(next.scenesSent.map((els) => els.map((e) => e.id))).toEqual([
    ["drawn-before-crash"],
  ])
})

/** What a real Room with this scene answers to the socket's dial. */
async function answerFromRoom(
  socket: FakeSocket,
  elements: SceneElement[],
  tamper: (message: ServerMessage) => void = () => {},
) {
  const registry = createRoomRegistry(
    async () => ({
      elements,
      access: null,
      readable: true,
      saveState: { envelope: {}, fileIds: null, sweptAt: 0 },
    }),
    async () => undefined,
  )
  const frames: ServerMessage[] = []
  await joinRoom(
    registry,
    "drawing",
    {
      id: "me",
      bufferedAmount: 0,
      send: (frame) => void frames.push(JSON.parse(frame)),
      publish: () => {},
      subscribe: () => {},
      close: () => {},
    },
    {
      userId: null,
      sessionId: null,
      displayName: null,
      image: null,
      canEdit: true,
      spaces: new Map(),
    },
    undefined,
    new URL(socket.url).searchParams.get("have"),
  )
  act(() => {
    for (const frame of frames) {
      tamper(frame)
      socket.receive(frame)
    }
  })
  const init = frames.find((frame) => frame.type === "SCENE_INIT")
  return init?.type === "SCENE_INIT" ? init.payload.elements : []
}

const twelve = () =>
  Array.from({ length: 12 }, (_, i) =>
    element(`el-${i}`, 1, { index: `a${i.toString(36)}` }),
  )

test("a first join of the scene the page loaded sends none of it again", async () => {
  const api = fakeExcalidraw(twelve())
  api.loaded = false
  const { socket, isUnsaved } = renderRoom(api)
  expect(await answerFromRoom(socket, twelve())).toEqual([])
  act(() => api.onLoaded())

  expect(api.scene()).toEqual(twelve())
  expect(socket.scenesSent).toEqual([])
  expect(isUnsaved()).toBe(false)
})

test("a rejoin gets what changed while it was away, and gives what it changed", async () => {
  const api = fakeExcalidraw(twelve())
  const { socket, change, latest, isUnsaved } = renderRoom(api)
  await answerFromRoom(socket, twelve())
  act(() => socket.close(1006))
  change(api.scene().map((el, i) => (i === 3 ? { ...el, version: 2 } : el)))
  waitOutBackoff()
  const next = latest()
  act(() => next.open())
  // While the dial is in the air, in place, as the canvas does it.
  const scene = [...api.scene()]
  scene[5].version = 2
  change(scene)

  const room = twelve()
  room[7] = { ...room[7], version: 2, isDeleted: true, updated: Date.now() }
  room.splice(1, 1, element("theirs", 1, { index: "a1" }))
  const sent = await answerFromRoom(next, room)

  expect(sent.length).toBeLessThan(room.length)
  expect(
    api.scene().flatMap((el) => (el.isDeleted ? [] : [[el.id, el.version]])),
  ).toEqual([
    ["el-0", 1],
    // Never in this Room, so it is sent there.
    ["el-1", 1],
    ["theirs", 1],
    ["el-2", 1],
    ["el-3", 2],
    ["el-4", 1],
    ["el-5", 2],
    ["el-6", 1],
    ["el-8", 1],
    ["el-9", 1],
    ["el-10", 1],
    ["el-11", 1],
  ])
  expect(next.scenesSent.map((els) => els.map((e) => e.id))).toEqual([
    ["el-1", "el-3", "el-5"],
  ])
  expect(isUnsaved()).toBe(true)
  act(() => next.acknowledge())
  expect(isUnsaved()).toBe(false)
})

const digests = (socket: FakeSocket) =>
  new URL(socket.url).searchParams.has("have")

test("a rebuilt scene that isn't the Room's is dropped for a whole one", async () => {
  // This tab's copy of el-3 is older, but its bucket is said to match.
  const api = fakeExcalidraw(twelve())
  const { socket, latest } = renderRoom(api)
  const room = twelve()
  room[3] = { ...room[3], version: 2, x: 99 }
  await answerFromRoom(socket, room, (message) => {
    if (message.type !== "SCENE_INIT") return
    message.payload.elements = []
    message.payload.same = Array.from({ length: 64 }, (_, bucket) => bucket)
  })
  expect(api.updateScene).not.toHaveBeenCalledWith(
    expect.objectContaining({ elements: expect.anything() }),
  )

  act(() => {
    vi.advanceTimersByTime(0)
  })
  const next = latest()
  expect(next).not.toBe(socket)
  expect(digests(next)).toBe(false)
  act(() => next.open())
  expect(await answerFromRoom(next, room)).toHaveLength(12)
  expect(api.scene()[3]).toMatchObject({ version: 2, x: 99 })

  // It stays on whole scenes.
  act(() => next.close(1006))
  waitOutBackoff()
  expect(digests(latest())).toBe(false)
})

test("a dial refused over its longer URL is followed by one without", async () => {
  const api = fakeExcalidraw(twelve())
  const { socket, latest } = renderRoom(api)
  expect(digests(socket)).toBe(true)
  act(() => socket.close(1006))
  waitOutBackoff()
  expect(digests(latest())).toBe(false)
  await answerFromRoom(latest(), twelve())

  // Once a join with a digest has worked, an outage keeps it for a while.
  act(() => latest().close(1006))
  waitOutBackoff()
  await answerFromRoom(latest(), twelve())
  const dials = Array.from({ length: 9 }, () => {
    act(() => latest().close(1006))
    waitOutBackoff()
    return digests(latest())
  })
  expect(dials).toEqual([...Array.from({ length: 8 }, () => true), false])
})

test("a member let back in as a guest has lost their session", () => {
  const joinedAs = (isGuest: boolean): ServerMessage => ({
    type: "ROOM_JOINED",
    payload: {
      connectionId: "self",
      participants: [
        {
          connectionId: "self",
          name: "Ada",
          color: PARTICIPANT_COLORS[0],
          isGuest,
          image: null,
        },
      ],
      canEdit: !isGuest,
    },
  })
  const { socket, lostSession, latest } = renderRoom(fakeExcalidraw())
  const rejoinAs = (isGuest: boolean) => {
    act(() => latest().close(1006))
    waitOutBackoff()
    act(() => latest().receive(joinedAs(isGuest)))
  }

  // A guest all along has none to lose.
  act(() => socket.receive(joinedAs(true)))
  expect(lostSession()).toBe(false)

  rejoinAs(false)
  rejoinAs(true)
  expect(lostSession()).toBe(true)
  rejoinAs(false)
  expect(lostSession()).toBe(false)
})

test("a link that died is reported, not retried", () => {
  const { socket, onLinkDead } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))

  act(() => socket.close(LINK_DEAD_CLOSE_CODE))
  waitOutBackoff()

  expect(onLinkDead).toHaveBeenCalledTimes(1)
  expect(sockets).toHaveLength(1)
})

test("a drawing trashed mid-session names who trashed it, and is not retried", () => {
  const { socket, onLinkDead } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))

  act(() => socket.close(DRAWING_TRASHED_CLOSE_CODE, "Ada"))
  waitOutBackoff()

  expect(onLinkDead).toHaveBeenCalledWith("Ada")
  expect(sockets).toHaveLength(1)
})

test("a damaged stored scene is reported, not retried", () => {
  const { socket, onSceneUnreadable } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))

  act(() => socket.close(SCENE_UNREADABLE_CLOSE_CODE))
  waitOutBackoff()

  expect(onSceneUnreadable).toHaveBeenCalledTimes(1)
  expect(sockets).toHaveLength(1)
})

test("a full room is reported, not retried", () => {
  const { socket, onRoomFull } = renderRoom(fakeExcalidraw())

  act(() => socket.close(ROOM_FULL_CLOSE_CODE))
  waitOutBackoff()

  expect(onRoomFull).toHaveBeenCalledTimes(1)
  expect(sockets).toHaveLength(1)
})

test("without a page for it, a first join waits for a seat, also through a blip", () => {
  const { socket, status, shutOut, latest } = renderRoom(
    fakeExcalidraw(),
    [],
    true,
  )

  act(() => socket.close(ROOM_FULL_CLOSE_CODE))
  expect(status()).toBe("full")
  expect(shutOut()).toBe(true)

  waitOutBackoff()
  act(() => latest().close(1006))
  expect(status()).toBe("full")

  waitOutBackoff()
  expect(sockets).toHaveLength(3)
  act(() => latest().receive(joined()))
  expect(status()).toBe("connected")
  expect(shutOut()).toBe(false)
})

test("an ended session stops the dialing and keeps the unsaved edits", () => {
  const { socket, status, shutOut, change, isUnsaved, onLinkDead } =
    openedRoom()
  change([element("a", 2)])

  act(() => socket.close(SIGNED_OUT_CLOSE_CODE))
  waitOutBackoff()

  expect(status()).toBe("signed-out")
  expect(shutOut()).toBe(true)
  expect(isUnsaved()).toBe(true)
  expect(sockets).toHaveLength(1)
  // It would take the canvas away.
  expect(onLinkDead).not.toHaveBeenCalled()
})

test("a quiet session is kept warm by the heartbeat", () => {
  const { socket } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))

  act(() => {
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS)
  })
  expect(socket.typesSent).toContain("PING")

  // Answered, so the socket is left alone.
  act(() => socket.receive({ type: "PONG", payload: {} }))
  act(() => {
    vi.advanceTimersByTime(HEARTBEAT_TIMEOUT_MS * 2)
  })
  expect(socket.readyState).not.toBe(3)
})

test("a socket that stops answering is dropped and dialed again", () => {
  // The half-open connection: still OPEN, delivering nothing. Without the
  // heartbeat nothing would ever notice, and the tab would sit there dead.
  const { socket } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))

  act(() => {
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS + HEARTBEAT_TIMEOUT_MS)
  })
  expect(socket.readyState).toBe(3)

  waitOutBackoff()
  expect(sockets).toHaveLength(2)
})

test("a silent socket is given up on before the browser closes it", () => {
  const { socket, status, latest } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))
  // A real close waits for the other side, which isn't there.
  socket.close = () => {}

  act(() => {
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS + HEARTBEAT_TIMEOUT_MS)
  })
  expect(status()).toBe("reconnecting")
  act(() => {
    vi.advanceTimersByTime(1)
  })
  expect(sockets).toHaveLength(2)

  act(() => latest().open())
  act(() => latest().receive(joined()))
  act(() => socket.emitClose())
  waitOutBackoff()
  expect(status()).toBe("connected")
  expect(sockets).toHaveLength(2)
})

test("a dial that hangs is given up on too", () => {
  const { socket, latest } = renderRoom(fakeExcalidraw())
  act(() => socket.close(1006))
  waitOutBackoff()
  latest().close = () => {}

  act(() => {
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS + HEARTBEAT_TIMEOUT_MS)
  })
  expect(sockets).toHaveLength(3)
})

// --- What the Room has not confirmed -------------------------------------

/** A joined tab whose drawing holds one element, "a". */
function openedRoom() {
  const api = fakeExcalidraw([element("a", 1)])
  const rendered = renderRoom(api)
  const join = (socket: FakeSocket) => {
    act(() => socket.receive(joined()))
    act(() =>
      socket.receive({
        type: "SCENE_INIT",
        payload: { elements: [element("a", 1)] },
      }),
    )
  }
  join(rendered.socket)
  return { ...rendered, join }
}

test("an edit counts as unsaved until the Room answers, sent or not", () => {
  const { socket, change, isUnsaved } = openedRoom()
  expect(isUnsaved()).toBe(false)

  change([element("a", 2)])
  expect(socket.scenesSent).toHaveLength(1)
  expect(isUnsaved()).toBe(true)

  act(() => socket.acknowledge())
  expect(isUnsaved()).toBe(false)
})

test("edits made while disconnected stay unsaved until the rejoin delivers them", () => {
  const { socket, change, isUnsaved, latest, join } = openedRoom()
  act(() => socket.close(1006))
  expect(isUnsaved()).toBe(false)
  change([element("a", 1), element("b", 1)])
  expect(isUnsaved()).toBe(true)

  waitOutBackoff()
  act(() => latest().open())
  join(latest())
  expect(isUnsaved()).toBe(true)
  act(() => latest().acknowledge())
  expect(isUnsaved()).toBe(false)
})

test("edits made before the first join count, and an untouched scene doesn't", () => {
  const { change, isUnsaved } = renderRoom(fakeExcalidraw([element("a", 1)]))
  expect(isUnsaved()).toBe(false)
  change([element("a", 2)])
  expect(isUnsaved()).toBe(true)
})

test("an unsent edit is still unsaved as another room starts", () => {
  const { change, isUnsaved, retoken, latest, join } = openedRoom()
  change([element("a", 2)])
  retoken("another-share-token")
  expect(isUnsaved()).toBe(true)

  act(() => latest().open())
  join(latest())
  act(() => latest().acknowledge())
  expect(isUnsaved()).toBe(false)
})

test("an edit the canvas has yet to report isn't lost in a merge", () => {
  const api = fakeExcalidraw([element("a", 1)])
  const { socket, isUnsaved } = renderRoom(api)
  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("a", 1)] },
    }),
  )
  api.setScene([element("a", 2)])
  act(() =>
    socket.receive({
      type: "SCENE_UPDATE",
      payload: { elements: [element("b", 1, { index: "a1" })] },
    }),
  )
  expect(socket.scenesSent.flat().map((e) => e.id)).toEqual(["a"])
  expect(isUnsaved()).toBe(true)
})

test("the status says so only once the answer is late", () => {
  const { socket, change, showsUnsaved } = openedRoom()
  const pass = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms)
    })
  change([element("a", 2)])
  pass(SLOW_ACK_MS - 1_000)
  expect(showsUnsaved()).toBe(false)
  pass(2_000)
  expect(showsUnsaved()).toBe(true)
  act(() => socket.acknowledge())
  pass(1_000)
  expect(showsUnsaved()).toBe(false)
})

test("leaving waits for the Room's answer, and gives up at once without a Room", async () => {
  const { socket, change, flushScene } = openedRoom()
  change([element("a", 2)])
  let flushed = false
  const flush = flushScene().then(() => {
    flushed = true
  })
  await act(async () => {})
  expect(flushed).toBe(false)
  act(() => socket.acknowledge())
  await flush

  act(() => socket.close(1006))
  await expect(flushScene()).rejects.toThrow()
})

// --- Repair, against a real Room ------------------------------------------

/** What arrives when a frame is sent: usually that frame. */
type Fault = (frame: string, socket: FakeSocket) => string[]

const sound: Fault = (frame) => [frame]

/** A Room that a test can break the way to. */
function brittleRoom(stored: SceneElement[]) {
  const registry = createRoomRegistry(
    async () => ({
      elements: stored,
      access: null,
      readable: true,
      saveState: { envelope: {}, fileIds: null, sweptAt: 0 },
    }),
    async () => {},
  )
  const seated = new Set<FakeSocket>()
  let toRoom = sound
  let toTab = sound
  const settle = () => act(() => vi.advanceTimersByTimeAsync(0))
  const deliver = (socket: FakeSocket, frame: string) => {
    for (const arrived of toTab(frame, socket))
      socket.receive(JSON.parse(arrived))
  }
  return {
    break: (faults: { toRoom?: Fault; toTab?: Fault } = {}) => {
      toRoom = faults.toRoom ?? sound
      toTab = faults.toTab ?? sound
    },
    scene: async () => (await roomElements(registry, "drawing")) ?? [],
    settle,
    /** Long enough for a check to go unanswered too. */
    fullSync: () =>
      act(() =>
        vi.advanceTimersByTimeAsync(
          SYNC_FULL_SCENE_INTERVAL_MS + CHECK_TIMEOUT_MS,
        ),
      ),
    async seat(id: string, socket: FakeSocket) {
      const peer: RoomPeer = {
        id,
        bufferedAmount: 0,
        send: (frame) => deliver(socket, frame),
        publish: (_topic, frame) => {
          for (const other of seated)
            if (other !== socket) deliver(other, frame)
        },
        subscribe: () => void seated.add(socket),
        close: () => {},
      }
      const wire = socket.send.bind(socket)
      socket.send = (data) => {
        wire(data)
        for (const arrived of toRoom(data, socket))
          void receiveFromPeer(registry, "drawing", peer, arrived)
      }
      socket.addEventListener("close", () => {
        seated.delete(socket)
        void leaveRoom(registry, "drawing", peer)
      })
      void joinRoom(
        registry,
        "drawing",
        peer,
        {
          userId: null,
          sessionId: null,
          displayName: id,
          image: null,
          canEdit: true,
          spaces: new Map(),
        },
        undefined,
        new URL(socket.url).searchParams.get("have"),
      )
      await settle()
    },
  }
}

const lose =
  (type: string, isLost = () => true): Fault =>
  (frame) =>
    frame.includes(`"type":"${type}"`) && isLost() ? [] : [frame]

const idsSent = (socket: FakeSocket) =>
  socket.scenesSent.map((elements) => elements.map((e) => e.id))

/** Elements a, b and c at these versions, in order, so a digest covers them. */
const abc = (...versions: [number, number, number]) =>
  versions.map((version, i) => element("abc"[i], version, { index: `a${i}` }))

/** Two tabs in one Room, each holding a, b and c. */
async function sharedRoom() {
  const stored = abc(1, 1, 1)
  const room = brittleRoom(stored)
  const [adas, graces] = [fakeExcalidraw(stored), fakeExcalidraw(stored)]
  const ada = renderRoom(adas)
  await room.seat("ada", ada.socket)
  const grace = renderRoom(graces)
  await room.seat("grace", grace.socket)
  return { room, ada, adas, grace, graces }
}

test("a lost edit is sent again, without the rest of the scene", async () => {
  const { room, ada, adas, graces } = await sharedRoom()
  room.break({ toRoom: lose("SCENE_UPDATE") })
  ada.change(abc(2, 1, 1))
  room.break()
  ada.change(abc(2, 2, 1))
  await room.settle()
  expect(graces.scene().map((e) => e.version)).toEqual([1, 2, 1])

  await room.fullSync()
  expect(idsSent(ada.socket)).toEqual([["a"], ["b"], ["a"]])
  expect(graces.scene()).toEqual(adas.scene())
  expect(await room.scene()).toEqual(adas.scene())
  expect(ada.isUnsaved()).toBe(false)

  // Nothing differs, so a later edit costs only itself.
  ada.change(abc(2, 2, 2))
  await room.fullSync()
  expect(idsSent(ada.socket).slice(3)).toEqual([["c"]])
})

test("a tab whose Room never answers the check sends its whole scene", async () => {
  const { room, ada, adas, graces } = await sharedRoom()
  room.break({ toRoom: lose("SCENE_UPDATE") })
  ada.change(abc(2, 1, 1))
  room.break({ toRoom: lose("SCENE_CHECK") })
  await room.fullSync()
  expect(idsSent(ada.socket)).toEqual([["a"], ["a", "b", "c"]])
  expect(graces.scene()).toEqual(adas.scene())
})

test("an edit first sent with the whole scene still counts as saved", async () => {
  const { room, ada, adas } = await sharedRoom()
  room.break({ toRoom: lose("SCENE_CHECK") })
  ada.change(abc(2, 1, 1))
  const late = abc(2, 2, 1)
  adas.setScene(late)
  await room.fullSync()
  expect(idsSent(ada.socket).at(-1)).toEqual(["a", "b", "c"])
  // The canvas reports it only now.
  ada.change(late)
  await room.settle()
  expect(ada.isUnsaved()).toBe(false)
})

test("a repair that is lost too is made again, but not forever", async () => {
  const { room, ada, adas, graces } = await sharedRoom()
  const ids = [["a"], ["a"]]
  room.break({ toRoom: lose("SCENE_UPDATE") })
  ada.change(abc(2, 1, 1))
  await room.fullSync()
  expect(idsSent(ada.socket)).toEqual(ids)
  room.break()
  await room.fullSync()
  expect(idsSent(ada.socket)).toEqual([...ids, ["a"]])
  expect(graces.scene()).toEqual(adas.scene())

  room.break({ toRoom: lose("SCENE_UPDATE") })
  ada.change(abc(3, 1, 1))
  for (let i = 0; i < 6; i++) await room.fullSync()
  expect(idsSent(ada.socket)).toHaveLength(3 + 4)
})

test("an edit whose answer is lost doesn't stay unsaved", async () => {
  const { room, ada } = await sharedRoom()
  room.break({ toTab: lose("SCENE_ACK") })
  ada.change(abc(2, 1, 1))
  await room.settle()
  room.break()
  expect(ada.isUnsaved()).toBe(true)
  await room.fullSync()
  expect(ada.isUnsaved()).toBe(false)
})

test("a tab that kept its copy while editing gets the Room's once it is done", async () => {
  const { room, ada, adas, grace, graces } = await sharedRoom()
  const idle = graces.getAppState()
  const editing = { ...idle, editingTextElement: { id: "a" } }
  graces.getAppState = () => editing

  ada.change(abc(2, 1, 1))
  await room.settle()
  // Still editing at the first sync, so its answer is turned down too.
  await room.fullSync()
  expect(graces.scene().map((e) => e.version)).toEqual([1, 1, 1])

  graces.getAppState = () => idle
  await room.fullSync()
  expect(idsSent(grace.socket)).toEqual([["a"], ["a"]])
  expect(graces.scene()).toEqual(adas.scene())
})

/** The digest join goes wrong: the tab can't put the Room's scene together. */
const spoilJoin =
  (isSpoiled = () => true): Fault =>
  (frame) => {
    const message = JSON.parse(frame)
    if (message.type !== "SCENE_INIT" || !message.payload.same) return [frame]
    if (isSpoiled()) message.payload.digest = "spoiled"
    return [JSON.stringify(message)]
  }

test("a check cut off by a digest rejoin leaves nothing behind, and later ones work", async () => {
  const { room, ada, adas, graces } = await sharedRoom()
  const answers: string[] = []
  room.break({
    toRoom: lose("SCENE_UPDATE"),
    toTab: (frame) => {
      if (!frame.includes('"type":"SCENE_CHECKED"')) return [frame]
      answers.push(frame)
      return []
    },
  })
  ada.change(abc(2, 1, 1))
  await act(() => vi.advanceTimersByTimeAsync(SYNC_FULL_SCENE_INTERVAL_MS))
  expect(answers).toHaveLength(1)

  act(() => ada.socket.close(1006))
  waitOutBackoff()
  const next = ada.latest()
  expect(digests(next)).toBe(true)
  act(() => next.open())
  // The dial hangs for as long as the lost check would have waited, and that
  // check's answer turns up in the middle of it.
  ada.change(abc(2, 2, 1))
  await act(() => vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS))
  expect(next.scenesSent).toEqual([])
  room.break()
  await room.seat("ada-again", next)
  expect(idsSent(next)).toEqual([["a", "b"]])
  act(() => ada.socket.receive(JSON.parse(answers[0])))
  await room.fullSync()
  expect(graces.scene()).toEqual(adas.scene())
  expect(await room.scene()).toEqual(adas.scene())

  // Lost after the rejoin, so found by a check on the new connection.
  room.break({ toRoom: lose("SCENE_UPDATE") })
  ada.change(abc(2, 2, 2))
  room.break()
  const sent = next.scenesSent.length
  await room.fullSync()
  expect(idsSent(next).slice(sent)).toEqual([["c"]])
  expect(graces.scene()).toEqual(adas.scene())
  expect(ada.isUnsaved()).toBe(false)
})

test("a digest rejoin that falls back to the whole scene still checks and repairs", async () => {
  const { room, ada, adas, graces } = await sharedRoom()
  room.break({ toRoom: lose("SCENE_UPDATE"), toTab: spoilJoin() })
  ada.change(abc(2, 1, 1))
  act(() => ada.socket.close(1006))
  waitOutBackoff()
  const spoiled = ada.latest()
  act(() => spoiled.open())
  await room.seat("ada-again", spoiled)
  await room.settle()
  const whole = ada.latest()
  expect(digests(spoiled)).toBe(true)
  expect(whole).not.toBe(spoiled)
  expect(digests(whole)).toBe(false)

  act(() => whole.open())
  await room.seat("ada-whole", whole)
  // Sent on joining and lost, so left to the check.
  expect(idsSent(whole)).toEqual([["a"]])
  room.break()
  await room.fullSync()
  expect(idsSent(whole)).toEqual([["a"], ["a"]])
  expect(graces.scene()).toEqual(adas.scene())
  expect(await room.scene()).toEqual(adas.scene())
  expect(ada.isUnsaved()).toBe(false)
})

/** Seeded, so a failure repeats. */
function randomFrom(seed: number) {
  let state = seed
  return (below: number) => {
    state = (state * 48271) % 2147483647
    return state % below
  }
}
type Random = ReturnType<typeof randomFrom>

/** Some edits wait until the next one went ahead of them. */
const outOfOrder = (random: Random): Fault => {
  const held = new Map<FakeSocket, string>()
  return (frame, socket) => {
    if (!frame.includes('"type":"SCENE_UPDATE"')) return [frame]
    const late = held.get(socket)
    held.delete(socket)
    if (late) return [frame, late]
    if (random(2) === 0) return [frame]
    held.set(socket, frame)
    return []
  }
}

/** The Room answers the frame, but took in only some of it. */
const inPart =
  (random: Random): Fault =>
  (frame) => {
    const message = JSON.parse(frame)
    if (message.type !== "SCENE_UPDATE") return [frame]
    const elements = message.payload.elements.filter(() => random(3) > 0)
    message.payload.elements = elements
    return [JSON.stringify(message)]
  }

const FAULTS: Record<
  string,
  (random: Random) => { toRoom?: Fault; toTab?: Fault }
> = {
  "edits are lost": (random) => ({
    toRoom: lose("SCENE_UPDATE", () => random(3) === 0),
  }),
  "answers are lost": (random) => ({
    toRoom: lose("SCENE_UPDATE", () => random(3) === 0),
    toTab: lose("SCENE_ACK", () => random(2) === 0),
  }),
  "edits arrive in part": (random) => ({ toRoom: inPart(random) }),
  "edits arrive out of order": (random) => ({ toRoom: outOfOrder(random) }),
  "digest joins go wrong": (random) => ({
    toRoom: lose("SCENE_UPDATE", () => random(3) === 0),
    toTab: spoilJoin(() => random(2) === 0),
  }),
  "checks are lost": (random) => ({
    toRoom: lose("SCENE_CHECK"),
    toTab: lose("SCENE_ACK", () => random(2) === 0),
  }),
}

test.each(Object.keys(FAULTS))(
  "everyone converges after %s, a dropped connection and a crash",
  async (name) => {
    const random = randomFrom(7)
    const stored = Array.from({ length: 12 }, (_, i) =>
      element(`e${i}`, 1, {
        index: `a${i.toString(36)}`,
        versionNonce: random(1e6),
      }),
    )
    let room = brittleRoom(stored)
    const tabs: {
      id: string
      api: ReturnType<typeof fakeExcalidraw>
      change: (elements: SceneElement[]) => void
      socket: FakeSocket
    }[] = []
    for (const id of ["ada", "grace", "wren"]) {
      const api = fakeExcalidraw(stored)
      const tab = renderRoom(api)
      await room.seat(id, tab.socket)
      tabs.push({ id, api, change: tab.change, socket: tab.socket })
    }
    const edit = ({ id, api, change }: (typeof tabs)[number]) => {
      const target = random(api.scene().length)
      const scene = api.scene().map((el, i) =>
        i === target
          ? {
              ...el,
              x: random(1e6),
              version: el.version + 1,
              versionNonce: random(1e6),
              isDeleted: random(6) === 0,
              index: `a${random(1e6)}`,
            }
          : el,
      )
      if (random(4) === 0)
        scene.push(
          element(`${id}-${random(1e6)}`, 1, { index: `a${random(1e6)}` }),
        )
      change(scene)
    }
    const edits = async () => {
      for (let i = 0; i < 40; i++) {
        if (random(10) === 0) await room.fullSync()
        edit(tabs[random(tabs.length)])
        if (random(3) === 0) await room.settle()
      }
      await room.settle()
    }
    const rejoin = async (tab: (typeof tabs)[number]) => {
      const before = sockets.length
      act(() => tab.socket.close(1006))
      edit(tab)
      waitOutBackoff()
      // A spoiled digest join dials again.
      for (let dial = before; dial < sockets.length; dial++) {
        tab.socket = sockets[dial]
        act(() => tab.socket.open())
        await room.seat(`${tab.id}-${dial}`, tab.socket)
        await room.settle()
      }
    }

    room.break(FAULTS[name](random))
    await edits()
    await rejoin(tabs[1])
    await edits()
    // The server crashed: the Room is back with an old scene.
    room = brittleRoom(stored)
    room.break(FAULTS[name](random))
    for (const tab of tabs) await rejoin(tab)
    await edits()

    room.break()
    for (const tab of tabs) edit(tab)
    await room.fullSync()
    const scene = await room.scene()
    for (const { api } of tabs)
      expect(orderByFractionalIndex([...api.scene()])).toEqual(scene)
  },
)

test("unmounting ends the retries", () => {
  const { socket } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))

  cleanup()
  act(() => socket.close(1006))
  waitOutBackoff()

  expect(sockets).toHaveLength(1)
})

test("a rejoin refused by the cap waits for a seat instead of losing the scene", () => {
  // The tab's old seat is still held server-side when it comes back. Sending
  // it to the "drawing full" page would unmount the canvas and take
  // everything it drew during the outage with it.
  const { socket, onRoomFull, status, latest } = renderRoom(fakeExcalidraw())
  act(() => socket.receive(joined()))

  act(() => socket.close(ROOM_FULL_CLOSE_CODE))

  expect(onRoomFull).not.toHaveBeenCalled()
  expect(status()).toBe("full")
  waitOutBackoff()
  expect(sockets).toHaveLength(2)

  // And it gets in once the stale seat is reclaimed.
  act(() => latest().open())
  act(() => latest().receive(joined()))
  expect(status()).toBe("connected")
})

test("a late close from a socket the hook has moved on from leaves the live one alone", () => {
  // Navigating from one share link to another keeps this component mounted.
  // The old socket's close is asynchronous and can land after the new one
  // has joined; resetting there would wipe the live connection's broadcaster
  // and quietly stop every local edit from going out.
  const api = fakeExcalidraw()
  const { socket, change, latest, retoken } = renderRoom(api)
  act(() => socket.receive(joined()))

  retoken("another-share-token")
  const next = latest()
  expect(next).not.toBe(socket)
  act(() => next.open())
  act(() => next.receive({ type: "SCENE_INIT", payload: { elements: [] } }))

  // The abandoned socket's close arrives now, out of order.
  act(() => socket.emitClose(1006))

  change([element("drawn-after", 1)])
  expect(next.scenesSent.map((els) => els.map((e) => e.id))).toEqual([
    ["drawn-after"],
  ])
})

// --- Images (spec §2.4) -----------------------------------------------------
//
// Bytes never cross the socket. What these check is the seam either side of
// that rule: a local blob reaching the HTTP endpoint before its element
// claims to be saved, and a peer's saved element pulling the bytes back.

const PNG = "data:image/png;base64,QUJDRA=="

/** Replaces `fetch` with one canned answer and records what was asked for. */
function stubFetch(response: {
  ok: boolean
  /** Only read when `ok` is false; 4xx is a verdict, 5xx is a bad day. */
  status?: number
  /** Rejects instead of answering — the offline case. */
  offline?: boolean
}) {
  const calls: { url: string; method: string; type?: string }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: { method?: string; body?: Blob }) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        ...(init?.body && { type: init.body.type }),
      })
      if (response.offline) return Promise.reject(new Error("offline"))
      return Promise.resolve({
        ok: response.ok,
        status: response.status ?? (response.ok ? 200 : 400),
        headers: new Headers({ "x-file-created": "7" }),
        blob: () => Promise.resolve(new Blob(["ABCD"], { type: "image/png" })),
      })
    }),
  )
  return calls
}

/** Lets the uploads, downloads and the canvas changes they cause settle. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(100))

test("an image pasted here is stored over HTTP, then syncs as a saved delta", async () => {
  const calls = stubFetch({ ok: true })
  const api = fakeExcalidraw()
  const { socket, change } = renderRoom(api)
  act(() => socket.receive({ type: "SCENE_INIT", payload: { elements: [] } }))

  change([image("img", 1, "file-1")], {
    "file-1": { id: "file-1", dataURL: PNG },
  })
  await settle()

  expect(calls).toEqual([
    {
      url: "/api/rooms/share-token/files/file-1",
      method: "POST",
      type: "image/png",
    },
  ])
  // The blob went over HTTP; what reaches the room is the element, now saved.
  const broadcast = socket.scenesSent.at(-1) ?? []
  expect(broadcast.map((e) => [e.id, e.status])).toEqual([["img", "saved"]])
  expect(socket.sent.join("")).not.toContain(PNG)
})

test("flushUploads waits for an upload still in flight", async () => {
  let answer!: () => void
  vi.stubGlobal(
    "fetch",
    vi.fn(
      () =>
        new Promise((resolve) => {
          answer = () => resolve({ ok: true, status: 200 })
        }),
    ),
  )
  const api = fakeExcalidraw()
  const { socket, change, flushUploads } = renderRoom(api)
  act(() => socket.receive({ type: "SCENE_INIT", payload: { elements: [] } }))
  change([image("img", 1, "file-1")], {
    "file-1": { id: "file-1", dataURL: PNG },
  })

  let flushed = false
  const flush = flushUploads().then(() => {
    flushed = true
  })
  await settle()
  expect(flushed).toBe(false)

  answer()
  await act(() => flush)
  expect(flushed).toBe(true)
})

test("the same blob is offered once, however often onChange fires", async () => {
  const calls = stubFetch({ ok: true })
  const api = fakeExcalidraw()
  const { socket, change } = renderRoom(api)
  act(() => socket.receive({ type: "SCENE_INIT", payload: { elements: [] } }))
  const files = { "file-1": { id: "file-1", dataURL: PNG } }

  change([image("img", 1, "file-1")], files)
  change([image("img", 1, "file-1")], files)
  await settle()

  expect(calls).toHaveLength(1)
})

test("images already stored are never uploaded back", async () => {
  // `restore()` hands stored images back as `pending` forever, so without the
  // loader's id list every visitor would POST the whole drawing on arrival.
  const calls = stubFetch({ ok: true })
  const api = fakeExcalidraw()
  const { socket, change } = renderRoom(api, ["file-1"])
  act(() => socket.receive({ type: "SCENE_INIT", payload: { elements: [] } }))

  change([image("img", 1, "file-1")], {
    "file-1": { id: "file-1", dataURL: PNG },
  })
  await settle()

  expect(calls.filter((call) => call.method === "POST")).toEqual([])
})

test("a peer's saved image is fetched and injected into the canvas", async () => {
  const calls = stubFetch({ ok: true })
  const api = fakeExcalidraw()
  const { socket } = renderRoom(api)

  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [image("img", 1, "file-1", "saved")] },
    }),
  )
  await settle()

  expect(calls).toEqual([
    { url: "/api/rooms/share-token/files/file-1?raw=1", method: "GET" },
  ])
  expect(api.addFiles).toHaveBeenCalledWith([
    { id: "file-1", mimeType: "image/png", dataURL: PNG, created: 7 },
  ])
})

test("a late joiner asks only for the bytes it is missing", async () => {
  const calls = stubFetch({ ok: true })
  const api = fakeExcalidraw([], { "file-1": { id: "file-1", dataURL: PNG } })
  const { socket } = renderRoom(api, ["file-1"])

  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: {
        elements: [
          image("has", 1, "file-1", "saved"),
          image("needs", 1, "file-2", "saved"),
        ],
      },
    }),
  )
  await settle()

  expect(calls.map((call) => call.url)).toEqual([
    "/api/rooms/share-token/files/file-2?raw=1",
  ])
})

test("images stored before the visit load in one canvas update", async () => {
  const calls = stubFetch({ ok: true })
  const api = fakeExcalidraw([], { "file-0": { id: "file-0", dataURL: PNG } })
  renderRoom(api, ["file-0", "file-1", "file-2", "file-3"])
  await settle()

  expect(calls.map((call) => call.url)).toEqual([
    "/api/rooms/share-token/files/file-1?raw=1",
    "/api/rooms/share-token/files/file-2?raw=1",
    "/api/rooms/share-token/files/file-3?raw=1",
  ])
  expect(api.addFiles).toHaveBeenCalledTimes(1)
  expect(Object.keys(api.files)).toEqual([
    "file-0",
    "file-1",
    "file-2",
    "file-3",
  ])
})

test("a peer's pending or errored image is never fetched", async () => {
  // Pending means the row isn't written yet; errored means it never will be.
  const calls = stubFetch({ ok: true })
  const api = fakeExcalidraw()
  const { socket } = renderRoom(api)

  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: {
        elements: [
          image("a", 1, "file-1", "pending"),
          image("b", 1, "file-2", "error"),
        ],
      },
    }),
  )
  await settle()

  expect(calls).toEqual([])
})

test("a missed fetch retries itself, in a room that has gone quiet", async () => {
  // Nothing else would ask again: fetchMissing only runs when a frame
  // arrives, and a room where everyone stopped drawing sends none.
  vi.useFakeTimers()
  const calls = stubFetch({ ok: false })
  const api = fakeExcalidraw()
  const { socket } = renderRoom(api)

  act(() =>
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [image("img", 1, "file-1", "saved")] },
    }),
  )
  await act(async () => {})
  expect(calls).toHaveLength(1)

  // No further frames — only the clock moves.
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  expect(calls).toHaveLength(2)
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  expect(calls).toHaveLength(3)

  // And then it gives up rather than hammering a 404 all session.
  await act(() => vi.advanceTimersByTimeAsync(30_000))
  expect(calls).toHaveLength(3)
})

test("an image added while disconnected uploads after the rejoin", async () => {
  stubFetch({ ok: true, offline: true })
  const files = { "file-1": { id: "file-1", dataURL: PNG } }
  const api = fakeExcalidraw([], files)
  const { socket, change, latest } = renderRoom(api)
  act(() => socket.close(1006))
  change([image("img", 1, "file-1")])
  await settle()
  expect(api.scene().map((e) => e.status)).toEqual(["pending"])

  const calls = stubFetch({ ok: true })
  await act(() => vi.advanceTimersByTimeAsync(RECONNECT_MAX_DELAY_MS))
  expect(calls).toEqual([])

  act(() => {
    latest().open()
    latest().receive({
      type: "ROOM_JOINED",
      payload: { connectionId: "me", participants: [], canEdit: true },
    })
    latest().receive({ type: "SCENE_INIT", payload: { elements: [] } })
  })
  await settle()
  expect(calls.map((call) => call.method)).toEqual(["POST"])
  const broadcast = latest().scenesSent.at(-1) ?? []
  expect(broadcast.map((e) => [e.id, e.status])).toEqual([["img", "saved"]])
})

test.each([
  ["a server error", 500],
  // The link was stopped or regenerated mid-session. That says nothing about
  // the picture, and the socket may well still be live — the eviction that
  // follows is a separate frame — so the room must not be told it is broken.
  ["an authorization refusal", 401],
])("%s is a blip, not a verdict on the image", async (_label, status) => {
  const calls = stubFetch({ ok: false, status })
  const api = fakeExcalidraw()
  const { socket, change } = renderRoom(api)
  act(() => socket.receive({ type: "SCENE_INIT", payload: { elements: [] } }))

  change([image("img", 1, "file-1")], {
    "file-1": { id: "file-1", dataURL: PNG },
  })
  await settle()

  expect(calls).toHaveLength(1)
  expect(api.scene().map((e) => e.status)).toEqual(["pending"])
})

test.each([
  ["too large", 413],
  ["too frequent", 429],
])("%s is a verdict, and errors the image at once", async (_label, status) => {
  const calls = stubFetch({ ok: false, status })
  const api = fakeExcalidraw()
  const { socket, change } = renderRoom(api)
  act(() => socket.receive({ type: "SCENE_INIT", payload: { elements: [] } }))

  change([image("img", 1, "file-1")], {
    "file-1": { id: "file-1", dataURL: PNG },
  })
  await settle()

  expect(calls).toHaveLength(1)
  expect(api.scene().map((e) => e.status)).toEqual(["error"])
})

test("the room is dialed while the canvas loads, and its scene waits for it", () => {
  const api = fakeExcalidraw([element("mine", 1)])
  api.loaded = false
  const { socket, status } = renderRoom(api)
  act(() => {
    socket.receive({
      type: "ROOM_JOINED",
      payload: { connectionId: "me", participants: [], canEdit: true },
    })
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("theirs", 1, { index: "a1" })] },
    })
    socket.receive({
      type: "SCENE_UPDATE",
      payload: { elements: [element("theirs", 2, { index: "a1" })] },
    })
  })
  expect(status()).toBe("connected")
  expect(api.updateScene).not.toHaveBeenCalled()

  act(() => api.onLoaded())

  expect(api.scene().map((e) => [e.id, e.version])).toEqual([
    ["mine", 1],
    ["theirs", 2],
  ])
  // The catch-up: what the room had never seen.
  expect(socket.scenesSent.map((sent) => sent.map((e) => e.id))).toEqual([
    ["mine"],
  ])
})

test("a held scene is dropped with the connection it came from", () => {
  const api = fakeExcalidraw()
  api.loaded = false
  const { socket } = renderRoom(api)
  act(() => {
    socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("stale", 1)] },
    })
    socket.close(1006)
    api.onLoaded()
  })
  expect(api.scene()).toEqual([])
})

test("a burst of cursors redraws the canvas once per frame", () => {
  const api = fakeExcalidraw()
  const { socket } = renderRoom(api)
  api.updateScene.mockClear()
  act(() => {
    for (let x = 0; x < 50; x++)
      socket.receive({
        type: "MOUSE_LOCATION",
        payload: {
          connectionId: `peer-${x % 5}`,
          pointer: { x, y: 0, tool: "pointer" },
          button: "up",
          selectedElementIds: {},
        },
      })
  })
  expect(api.updateScene).not.toHaveBeenCalled()
  act(() => vi.advanceTimersToNextFrame())
  expect(api.updateScene).toHaveBeenCalledTimes(1)
})

// --- Edits from the Room, merged together --------------------------------

const update = (...elements: SceneElement[]): ServerMessage => ({
  type: "SCENE_UPDATE",
  payload: { elements },
})
const versionsOf = (elements: readonly SceneElement[]) =>
  Object.fromEntries(elements.map((e) => [e.id, e.version]))

/** A joined tab whose drawing holds "a". */
function joinedRoom() {
  const api = fakeExcalidraw([element("a", 1)])
  const rendered = renderRoom(api)
  act(() =>
    rendered.socket.receive({
      type: "SCENE_INIT",
      payload: { elements: [element("a", 1)] },
    }),
  )
  api.updateScene.mockClear()
  return { api, ...rendered }
}

/** Merges take `ms` from here on. */
function slowMerges(api: ReturnType<typeof fakeExcalidraw>, ms: () => number) {
  const merge = api.updateScene.getMockImplementation()
  api.updateScene.mockImplementation((data) => {
    if (data.elements) vi.advanceTimersByTime(ms())
    merge?.(data)
  })
}
const MERGE_MS = 60
/** Longer than the rest after such a merge. */
const REST_MS = 80
/** Lets the merge be timed. */
const DRAWN_MS = 2
const elapse = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const hideTab = (hidden: boolean) =>
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden)

/** Edits come faster than merges, up to version 5. The next ones wait. */
function fallBehind(
  { api, socket }: Pick<ReturnType<typeof joinedRoom>, "api" | "socket">,
  edit: (version: number) => SceneElement,
) {
  slowMerges(api, () => MERGE_MS)
  for (let version = 2; version <= SLOW_MERGES + 2; version++)
    act(() => socket.receive(update(edit(version))))
  expect(api.scene().map((e) => e.version)).toEqual([5])
}

/** A tab that can't keep up, just after a merge: "a" is at 5, and edits wait. */
function busyRoom() {
  const room = joinedRoom()
  fallBehind(room, (version) => element("a", version))
  room.api.updateScene.mockClear()
  return room
}

test("each edit shows as it arrives while the canvas keeps up", () => {
  const { api, socket } = joinedRoom()
  slowMerges(api, () => 10)
  for (let version = 2; version < 40; version++) {
    act(() => socket.receive(update(element("a", version))))
    expect(versionsOf(api.scene())).toEqual({ a: version })
    if (version % 3 === 0) elapse(17)
  }
})

test("a slow canvas shows each edit as it arrives if it is done before the next", () => {
  const { api, socket } = joinedRoom()
  slowMerges(api, () => MERGE_MS)
  for (let version = 2; version < 20; version++) {
    act(() => socket.receive(update(element("a", version))))
    expect(versionsOf(api.scene())).toEqual({ a: version })
    elapse(DRAWN_MS)
  }
})

test("a canvas that can't keep up rests, then merges the newest copies together", () => {
  const { api, socket } = busyRoom()

  act(() => {
    socket.receive(update(element("b", 7, { index: "a1", isDeleted: true })))
    socket.receive(update(element("a", 7)))
    socket.receive(update(element("a", 6), element("b", 6, { index: "a1" })))
  })
  elapse(MERGE_MS / 2)
  expect(api.updateScene).not.toHaveBeenCalled()
  elapse(MERGE_MS / 2 + DRAWN_MS)
  expect(api.updateScene).toHaveBeenCalledTimes(1)
  expect(versionsOf(api.scene())).toEqual({ a: 7, b: 7 })
  expect(api.scene().find((e) => e.id === "b")?.isDeleted).toBe(true)
  expect(socket.scenesSent).toEqual([])
})

test("the rests end once edits come no faster than merges", () => {
  const { api, socket } = busyRoom()
  elapse(REST_MS)
  for (let version = 6; version < 20; version++) {
    act(() => socket.receive(update(element("a", version))))
    expect(versionsOf(api.scene())).toEqual({ a: version })
    elapse(DRAWN_MS)
  }
})

test("one fast merge ends the rests", () => {
  const { api, socket } = busyRoom()
  api.updateScene.mockImplementation(({ elements }) => {
    if (elements) api.setScene(elements)
  })
  const receive = (version: number) =>
    act(() => socket.receive(update(element("a", version))))
  for (const version of [6, 7, 8]) receive(version)
  expect(versionsOf(api.scene())).toEqual({ a: 5 })
  elapse(REST_MS)
  for (const version of [9, 10, 11]) {
    receive(version)
    expect(versionsOf(api.scene())).toEqual({ a: version })
  }
})

test("a hidden tab never rests, as its timers are held back", () => {
  const { api, socket } = busyRoom()
  hideTab(true)
  act(() => socket.receive(update(element("a", 6))))
  expect(versionsOf(api.scene())).toEqual({ a: 6 })
})

test.each(INPUT_EVENTS)(
  "a %s acts on a scene with the waiting edits",
  (type) => {
    const { api, socket } = busyRoom()
    let seen: unknown
    const read = () => {
      seen = versionsOf(api.scene())
    }
    document.body.addEventListener(type, read, { once: true })
    act(() => {
      socket.receive(update(element("a", 6)))
      document.body.dispatchEvent(new Event(type, { bubbles: true }))
    })
    expect(seen).toEqual({ a: 6 })
  },
)

/** Edits that come too fast for the canvas each show as they arrive. */
function expectNoWait({ api, socket }: ReturnType<typeof joinedRoom>) {
  for (let version = 6; version < 6 + 2 * SLOW_MERGES; version++) {
    act(() => socket.receive(update(element("a", version))))
    expect(versionsOf(api.scene())).toEqual({ a: version })
  }
}

test("a shape held still takes the edits that arrive, so a drag on keeps them", () => {
  const room = busyRoom()
  fireEvent.pointerDown(document.body, { pointerId: 1 })
  elapse(ACTIVE_MS)
  expectNoWait(room)
  // The release may be handled late too.
  fireEvent.pointerUp(document.body, { pointerId: 1 })
  act(() => room.socket.receive(update(element("a", 20))))
  expect(versionsOf(room.api.scene())).toEqual({ a: 20 })
})

test.each([
  { cursorButton: "down" },
  { editingTextElement: {} },
  { multiElement: {} },
  { selectedLinearElement: { isEditing: true } },
  { croppingElementId: "a" },
  { editingFrame: "a" },
])("no edit waits during %o", (appState) => {
  const room = busyRoom()
  room.api.appState = appState
  elapse(REST_MS)
  expectNoWait(room)
})

test("a merge that throws as the connection drops doesn't stop the next dial", () => {
  const { api, socket, latest } = busyRoom()
  const logged = vi.spyOn(console, "error").mockImplementation(() => {})
  act(() => socket.receive(update(element("a", 6))))
  api.updateScene.mockImplementation(({ elements }) => {
    if (elements) throw new Error("unreadable")
  })
  act(() => socket.close(1006))
  expect(logged).toHaveBeenCalledOnce()
  waitOutBackoff()
  expect(latest()).not.toBe(socket)
})

test("an edit waiting as an image is stored doesn't undo its saved status", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 204 })),
  )
  const api = fakeExcalidraw([], {
    "file-1": { id: "file-1", dataURL: "data:image/png;base64,AA==" },
  })
  const { socket, change, flushUploads } = renderRoom(api)
  act(() => socket.receive({ type: "SCENE_INIT", payload: { elements: [] } }))
  change([image("img", 1, "file-1")])
  // Someone moves it before the upload is done, and the last move waits.
  fallBehind({ api, socket }, (version) => image("img", version, "file-1"))
  act(() => socket.receive(update(image("img", 6, "file-1"))))
  expect(api.scene().map((e) => e.version)).toEqual([5])
  await act(() => flushUploads())
  elapse(REST_MS)
  expect(api.scene().map((e) => [e.version, e.status])).toEqual([[7, "saved"]])
})

test("edits still waiting as the connection drops reach the canvas", () => {
  const { api, socket } = busyRoom()

  act(() => {
    socket.receive(update(element("a", 6)))
    socket.close(1006)
  })
  expect(versionsOf(api.scene())).toEqual({ a: 6 })

  // Nothing is left to land on what comes next.
  api.updateScene.mockClear()
  elapse(REST_MS)
  expect(api.updateScene.mock.calls.filter(([u]) => u.elements)).toEqual([])
})

test("the check of the scene counts the edits still waiting", () => {
  const { api, change, ...room } = joinedRoom()
  change([element("a", 2)])
  elapse(SYNC_FULL_SCENE_INTERVAL_MS - SLOW_MERGES * MERGE_MS - REST_MS)
  fallBehind({ api, ...room }, (version) => element("a", version))
  act(() => room.socket.receive(update(element("a", 6))))
  expect(versionsOf(api.scene())).toEqual({ a: 5 })
  elapse(REST_MS - MERGE_MS)
  expect(room.socket.typesSent.at(-1)).toBe("SCENE_CHECK")
  expect(versionsOf(api.scene())).toEqual({ a: 6 })
})

test("a tab and its Room agree after edits cross in any order", () => {
  let waits = 0
  for (let seed = 1; seed <= 200; seed++) {
    let state = seed
    const below = (n: number) => {
      state = (state * 48271) % 2147483647
      return state % n
    }
    const ids = ["a", "b", "c", "d"]
    const start = ids.map((id, i) => element(id, 1, { index: `a${i}` }))
    // Someone else's edits reach the Room at once; this tab's lag behind.
    const inRoom = new Map(start.map((e) => [e.id, e]))
    const byOthers = new Set<number>()
    const edited = (e: SceneElement): SceneElement => ({
      ...e,
      version: e.version + 1 + below(2),
      versionNonce: below(1_000_000_000),
      isDeleted: below(5) === 0,
    })

    const api = fakeExcalidraw(start)
    const { change, isUnsaved, latest } = renderRoom(api)
    let isSlow = false
    slowMerges(api, () => (isSlow ? 20 + below(40) : below(10)))
    let read = 0
    let connected = false
    // The person works for a while, then only watches.
    let isWatching = false
    let isPressed = false
    let idleSince = 0
    const input = (type: string) => {
      idleSince = performance.now()
      fireEvent(document.body, new PointerEvent(type, { bubbles: true }))
    }
    // What the Room sent this tab. On `main` it is all on the canvas.
    const sent = new Map<string, SceneElement>()
    const isBehind = (id: string) => {
      const theirs = sent.get(id)
      const mine = api.scene().find((e) => e.id === id)
      return (
        !!theirs &&
        !!mine &&
        mine.versionNonce !== theirs.versionNonce &&
        !shouldDiscardRemoteElement({}, mine, theirs)
      )
    }
    const editHere = (id: string) => {
      const isActive =
        isPressed || performance.now() - idleSince < ACTIVE_MS - 1
      if (!isActive || below(3) === 0) input("keydown")
      // Else it would undo what someone else did to the same element.
      expect(isBehind(id), `seed ${seed}`).toBe(false)
      change(api.scene().map((e) => (e.id === id ? edited(e) : e)))
    }
    const join = () => {
      connected = true
      for (const e of inRoom.values()) sent.set(e.id, e)
      read = latest().sent.length
      act(() =>
        latest().receive({
          type: "SCENE_INIT",
          payload: { elements: [...inRoom.values()] },
        }),
      )
    }
    const roomReadsOne = () => {
      const { type, payload } = JSON.parse(latest().sent[read++])
      if (type !== "SCENE_UPDATE") return
      const refused: SceneElement[] = []
      for (const theirs of payload.elements as SceneElement[]) {
        // Never an edit it was sent.
        expect(byOthers).not.toContain(theirs.versionNonce)
        const mine = inRoom.get(theirs.id)
        if (mine && shouldDiscardRemoteElement({}, mine, theirs))
          refused.push(mine)
        else inRoom.set(theirs.id, theirs)
      }
      act(() => {
        if (refused.length > 0) latest().receive(update(...refused))
        latest().receive({ type: "SCENE_ACK", payload: { seq: payload.seq } })
      })
    }
    const rejoin = () => {
      waitOutBackoff()
      act(() => latest().open())
      join()
    }

    join()
    for (let step = 0; step < 150; step++) {
      const id = ids[below(ids.length)]
      const action = below(20)
      if (action < 6) {
        const theirs = edited(inRoom.get(id) as SceneElement)
        byOthers.add(theirs.versionNonce)
        inRoom.set(id, theirs)
        if (connected) {
          sent.set(id, theirs)
          act(() => latest().receive(update(theirs)))
          if (isBehind(id)) waits++
        }
      } else if (action < 11) {
        if (!isWatching) editHere(id)
      } else if (action === 11) {
        if (isWatching) continue
        isPressed = !isPressed
        input(isPressed ? "pointerdown" : "pointerup")
      } else if (action < 15) act(() => vi.advanceTimersByTime(below(40)))
      else if (action < 18) {
        if (connected && read < latest().sent.length) roomReadsOne()
      } else if (action === 18) {
        hideTab(below(3) === 0)
        isSlow = below(3) > 0
        isWatching = !isWatching
        if (isPressed) input("pointerup")
        isPressed = false
        act(() => vi.advanceTimersByTime(ACTIVE_MS))
      } else if (!connected) rejoin()
      else {
        // What the Room hasn't read is lost.
        connected = false
        act(() => latest().close(1006))
      }
    }
    if (!connected) rejoin()
    while (read < latest().sent.length) roomReadsOne()
    act(() => vi.advanceTimersByTime(1_000))

    expect(api.scene(), `seed ${seed}`).toEqual(ids.map((id) => inRoom.get(id)))
    expect(isUnsaved()).toBe(false)
    cleanup()
    hideTab(false)
    sockets = []
  }
  expect(waits).toBeGreaterThan(100)
})

test("a cursor carries the selection until the Room has it, and after a change", () => {
  const api = fakeExcalidraw()
  const { socket, movePointer } = renderRoom(api)
  const lastSelection = () => socket.cursorsSent.at(-1)?.selectedElementIds
  const acknowledge = () =>
    socket.receive({
      type: "SELECTION_ACK",
      payload: { seq: socket.cursorsSent.at(-1)?.selectionSeq },
    })
  api.selectedElementIds = { a: true }

  movePointer()
  expect(lastSelection()).toEqual({ a: true })
  // The Room may have dropped it.
  movePointer()
  expect(lastSelection()).toEqual({ a: true })
  acknowledge()
  movePointer()
  expect(lastSelection()).toBeUndefined()

  api.selectedElementIds = {}
  movePointer()
  expect(lastSelection()).toEqual({})
  // An answer about an earlier selection says nothing about this one.
  socket.receive({ type: "SELECTION_ACK", payload: { seq: 1 } })
  movePointer()
  expect(lastSelection()).toEqual({})
})

test("a selection held back by a full buffer goes out with the next cursor", () => {
  const api = fakeExcalidraw()
  const { socket, movePointer } = renderRoom(api)
  socket.bufferedAmount = 1024 * 1024
  api.selectedElementIds = { a: true }
  movePointer()
  expect(socket.cursorsSent).toEqual([])

  socket.bufferedAmount = 0
  movePointer()
  expect(socket.cursorsSent.at(-1)?.selectedElementIds).toEqual({ a: true })
})

test("a rejoin sends the unchanged selection again", () => {
  const api = fakeExcalidraw()
  const { socket, latest, movePointer } = renderRoom(api)
  api.selectedElementIds = { a: true }
  movePointer()
  socket.receive({ type: "SELECTION_ACK", payload: { seq: 1 } })

  act(() => socket.close(1006))
  waitOutBackoff()
  act(() => latest().open())
  // Late, from the connection that is gone.
  socket.receive({ type: "SELECTION_ACK", payload: { seq: 1 } })
  movePointer()

  expect(latest()).not.toBe(socket)
  expect(latest().typesSent).toContain("KEEPS_SELECTIONS")
  expect(latest().cursorsSent.at(-1)?.selectedElementIds).toEqual({ a: true })
})

test("a cursor without a selection leaves the peer's last one in place", () => {
  const api = fakeExcalidraw()
  const { socket } = renderRoom(api)
  const shown = () =>
    api.updateScene.mock.calls.at(-1)?.[0].collaborators?.get("peer")
  const cursor = (x: number, selectedElementIds?: Record<string, true>) =>
    act(() => {
      socket.receive({
        type: "MOUSE_LOCATION",
        payload: {
          connectionId: "peer",
          pointer: { x, y: 0, tool: "pointer" },
          button: "up",
          selectedElementIds,
        },
      })
      vi.advanceTimersToNextFrame()
    })
  act(() =>
    socket.receive({
      type: "PARTICIPANTS",
      payload: {
        participants: [
          {
            connectionId: "peer",
            name: "Wren",
            color: PARTICIPANT_COLORS[0],
            isGuest: true,
            image: null,
          },
        ],
      },
    }),
  )

  cursor(1, { a: true })
  cursor(2)
  expect(shown()).toMatchObject({
    pointer: { x: 2 },
    selectedElementIds: { a: true },
  })
  cursor(3, {})
  expect(shown()?.selectedElementIds).toEqual({})
})
