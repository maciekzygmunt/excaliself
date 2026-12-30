/**
 * Client half of the room socket. Cursors and scene traffic never touch React
 * state (they fire ~30 Hz); only the roster is state. Reconnects forever.
 */

import {
  CaptureUpdateAction,
  reconcileElements,
  restoreElements,
} from "@excalidraw/excalidraw"
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type {
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  SocketId,
  UserToFollow,
} from "@excalidraw/excalidraw/types"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { SIGNED_OUT_CLOSE_CODE } from "@/features/list-updates/protocol"
import { createReconnectBackoff } from "@/lib/socket/backoff"
import { createHeartbeat, type Heartbeat } from "@/lib/socket/heartbeat"
import { toCollaborators } from "./collaborators"
import { createDelivery } from "./delivery"
import { utf8ByteLength } from "./frame-cap"
import type {
  ClientMessage,
  Participant,
  PointerUpdate,
  SceneElement,
  ServerMessage,
} from "./protocol"
import {
  DRAWING_TRASHED_CLOSE_CODE,
  LINK_DEAD_CLOSE_CODE,
  parseServerMessage,
  ROOM_FULL_CLOSE_CODE,
  SCENE_UNREADABLE_CLOSE_CODE,
} from "./protocol"
import { type RoomPath, roomSocketUrl } from "./room-url"
import { differsIn, hashScene, type SceneDifference } from "./scene-check"
import { digestScene, withHeld } from "./scene-digest"
import {
  createSceneBroadcaster,
  SYNC_FULL_SCENE_INTERVAL_MS,
  splitSceneFrames,
} from "./scene-sync"
import { createSendPace } from "./send-pace"
import { CURSOR_INTERVAL_MS, createDroppableThrottle } from "./throttle"
import { useFollow } from "./use-follow"
import { useRoomFiles } from "./use-room-files"

/** Drop (not queue) cursor/viewport frames past this; they supersede themselves. */
const BACKPRESSURE_BYTES = 8 * 1024

/** How long the Room has to answer a check. */
export const CHECK_TIMEOUT_MS = 10_000

/** How often a tab looks again after it had to repair something. */
const MAX_RECHECKS = 2

/** How often `unsaved` is worked out. */
const UNSAVED_CHECK_MS = 1_000

/** Messages that act on the canvas, so they wait until it has its own scene. */
type CanvasMessage = Extract<
  ServerMessage,
  {
    type:
      | "SCENE_INIT"
      | "SCENE_UPDATE"
      | "FOLLOWED_BY"
      | "USER_VISIBLE_SCENE_BOUNDS"
  }
>

/** What Excalidraw's `onPointerUpdate` hands us; selection comes from appState. */
type PointerMove = Omit<PointerUpdate, "selectedElementIds">

/** Only `reconnecting` shows an indicator; the first dial is under the page loader. */
export type ConnectionStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  /** Waiting for a seat: still dialing, and joins once there is one. */
  | "full"
  /** Final. */
  | "signed-out"

/** What the presence chrome reads from a room. */
export type RoomPresence = Pick<
  ReturnType<typeof useRoom>,
  "others" | "followedParticipant" | "toggleFollow" | "stopFollowing"
>

export function useRoom(options: {
  /** The Room's address; null keeps the socket closed. */
  room: RoomPath | null
  /** Where this visitor reads the drawing's images, in the Room or not. */
  source: RoomPath
  /** Guest display name; null for members, whose name the server takes from the session. */
  name: string | null
  excalidrawAPI: ExcalidrawImperativeAPI | null
  /** The first join found no seat. Without this, the tab waits for one. */
  onRoomFull?: () => void
  /**
   * The room refused this tab (link dead, drawing trashed); the socket stops
   * and the page re-resolves. `trashedBy` names who trashed it, for members
   * only, and is null on the trasher's own tabs.
   */
  onLinkDead: (trashedBy: string | null) => void
  /** The stored scene is damaged, so no room opens; the socket stops. */
  onSceneUnreadable: () => void
  /** Images the server holds. Must be referentially stable. */
  storedFileIds: readonly string[]
  /** The scene the canvas opens with; the first dial happens before it loads. */
  openedWith: ExcalidrawInitialDataState["elements"]
}) {
  const {
    room,
    source,
    name,
    excalidrawAPI,
    onRoomFull,
    onLinkDead,
    onSceneUnreadable,
    storedFileIds,
    openedWith,
  } = options

  const [participants, setParticipants] = useState<Participant[]>([])
  const [selfConnectionId, setSelfConnectionId] = useState<string | null>(null)
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("connecting")
  // From the last join; kept across reconnects so the canvas doesn't flicker.
  const [canEdit, setCanEdit] = useState<boolean | null>(null)
  const [unsaved, setUnsaved] = useState(false)
  const [lostSession, setLostSession] = useState(false)
  const wasMemberRef = useRef(false)

  const socketRef = useRef<WebSocket | null>(null)
  const broadcasterRef = useRef(createSceneBroadcaster())
  const sceneInitializedRef = useRef(false)
  const deliveryRef = useRef(createDelivery())
  const nextSeqRef = useRef(0)
  const paceRef = useRef(createSendPace())
  /** The scene with edits held by the pace; null for ordinary edits. */
  const waitingRef = useRef<readonly OrderedExcalidrawElement[] | null>(null)
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Waiting in `flushScene`. */
  const flushedRef = useRef<(() => void)[]>([])
  const fullSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const checkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const recheckRef = useRef(0)
  /** The latest `takeEdits`, which queues the check that needs it. */
  const takeEditsRef = useRef((_: readonly OrderedExcalidrawElement[]) => {})
  const pointersRef = useRef(new Map<string, PointerUpdate>())
  /** The selection last sent on this connection. Null `ids`: none yet. */
  const selectionRef = useRef<{
    ids: PointerUpdate["selectedElementIds"] | null
    seq: number
    /** The Room has it, so cursors leave it out. */
    acknowledged: boolean
  }>({ ids: null, seq: 0, acknowledged: false })
  const participantsRef = useRef<Participant[]>([])
  const selfConnectionIdRef = useRef<string | null>(null)
  // Refs keep the socket effect keyed on the room only; a rename must not reconnect.
  const apiRef = useRef(excalidrawAPI)
  apiRef.current = excalidrawAPI
  const openedWithRef = useRef(openedWith)
  openedWithRef.current = openedWith
  const nameRef = useRef(name)
  nameRef.current = name
  const onRoomFullRef = useRef(onRoomFull)
  onRoomFullRef.current = onRoomFull
  const onLinkDeadRef = useRef(onLinkDead)
  onLinkDeadRef.current = onLinkDead
  const onSceneUnreadableRef = useRef(onSceneUnreadable)
  onSceneUnreadableRef.current = onSceneUnreadable

  // The canvas resets its scene as it finishes loading, after it hands out its
  // API. The room is dialed before that; what it sends for the canvas waits.
  const canvasReadyRef = useRef(false)
  const heldRef = useRef<CanvasMessage[]>([])

  const cursorFrameRef = useRef(0)
  const pushCollaborators = useCallback(() => {
    cancelAnimationFrame(cursorFrameRef.current)
    cursorFrameRef.current = 0
    if (!canvasReadyRef.current) return
    apiRef.current?.updateScene({
      collaborators: toCollaborators({
        participants: participantsRef.current,
        pointers: pointersRef.current,
        selfConnectionId: selfConnectionIdRef.current,
      }),
    })
  }, [])

  /** Cursors of a whole room redraw the canvas once per frame, not per message. */
  const queueCollaborators = useCallback(() => {
    if (cursorFrameRef.current === 0)
      cursorFrameRef.current = requestAnimationFrame(pushCollaborators)
  }, [pushCollaborators])

  const setRoster = useCallback(
    (roster: Participant[]) => {
      participantsRef.current = roster
      setParticipants(roster)
      const present = new Set(roster.map((p) => p.connectionId))
      for (const id of pointersRef.current.keys()) {
        if (!present.has(id)) pointersRef.current.delete(id)
      }
      pushCollaborators()
    },
    [pushCollaborators],
  )

  const sendFrame = useCallback((frame: string) => {
    const socket = socketRef.current
    if (socket?.readyState !== WebSocket.OPEN) return false
    socket.send(frame)
    return true
  }, [])
  const send = useCallback(
    (message: ClientMessage) => sendFrame(JSON.stringify(message)),
    [sendFrame],
  )

  const isBackedUp = useCallback(
    () => (socketRef.current?.bufferedAmount ?? 0) > BACKPRESSURE_BYTES,
    [],
  )

  // Image bytes ride HTTP, not the socket.
  const files = useRoomFiles({
    room,
    source,
    excalidrawAPI,
    storedFileIds,
    reconnecting:
      connectionStatus !== "connecting" && connectionStatus !== "connected",
  })
  const { uploadPending, fetchMissing, flushUploads, imagesLoaded } = files

  const follow = useFollow({ excalidrawAPI, send, isBackedUp })
  const followRef = useRef(follow)
  followRef.current = follow

  /**
   * Splits large scenes so no frame trips the server's size cap. Only edits
   * count for the pace: they need not wait for the answer to a repair.
   */
  const sendScene = useCallback(
    (elements: SceneElement[], areEdits = false) => {
      let sent = false
      for (const frame of splitSceneFrames(elements, nextSeqRef.current)) {
        nextSeqRef.current = frame.seq + 1
        if (!sendFrame(frame.json)) continue
        deliveryRef.current.sent(frame.seq, frame.elements)
        if (areEdits)
          paceRef.current.sent(frame.seq, utf8ByteLength(frame.json))
        sent = true
      }
      return sent
    },
    [sendFrame],
  )

  /** Whether this tab has an edit the Room may not have. */
  const isUnsaved = useCallback(() => deliveryRef.current.isUnsaved(), [])

  /** For autosave, while there is no Room; see `createDelivery`. */
  const saving = useCallback(() => deliveryRef.current.saving(), [])

  const settleFlushes = useCallback(() => {
    if (isUnsaved()) return
    for (const resolve of flushedRef.current.splice(0)) resolve()
  }, [isUnsaved])

  /** Re-sends the full scene, unless the Room answers the check in time. */
  const awaitCheck = useCallback(() => {
    if (checkTimerRef.current !== null) clearTimeout(checkTimerRef.current)
    checkTimerRef.current = setTimeout(() => {
      checkTimerRef.current = null
      // The check still waits its turn on a slow uplink.
      if (isBackedUp()) return awaitCheck()
      const elements = apiRef.current?.getSceneElementsIncludingDeleted()
      if (!elements) return
      // As in `answerCheck`.
      takeEditsRef.current(elements)
      sendScene(broadcasterRef.current.full(elements))
    }, CHECK_TIMEOUT_MS)
  }, [sendScene, isBackedUp])

  const queueCheck = useCallback(() => {
    if (fullSyncTimerRef.current !== null) return
    fullSyncTimerRef.current = setTimeout(() => {
      fullSyncTimerRef.current = null
      const elements = apiRef.current?.getSceneElementsIncludingDeleted()
      if (!elements) return
      const hashes = hashScene(elements, Date.now())
      if (send({ type: "SCENE_CHECK", payload: { hashes } })) awaitCheck()
    }, SYNC_FULL_SCENE_INTERVAL_MS)
  }, [send, awaitCheck])

  /** Checks the scene after a change here; an idle room stays quiet. */
  const queueFullSync = useCallback(() => {
    recheckRef.current = MAX_RECHECKS
    queueCheck()
  }, [queueCheck])

  /** Sends the held edits as they are now, not each step that led there. */
  const sendNow = useCallback(() => {
    const elements = waitingRef.current
    if (!elements) return
    waitingRef.current = null
    // The canvas changes elements in place before it reports them. Unnoted, a
    // change sent here would pass for a later edit that never went out.
    deliveryRef.current.changed(elements)
    sendScene(broadcasterRef.current.catchUp(elements), true)
    queueFullSync()
  }, [sendScene, queueFullSync])

  /** Sends the held edits, if any, once the pace allows. */
  const sendWaiting = useCallback(() => {
    if (holdTimerRef.current !== null) clearTimeout(holdTimerRef.current)
    holdTimerRef.current = null
    if (!waitingRef.current) return
    const wait = paceRef.current.wait()
    if (wait > 0) holdTimerRef.current = setTimeout(sendWaiting, wait)
    else sendNow()
  }, [sendNow])

  /** Resolves once the Room has every edit. Rejects at once with no Room. */
  const flushScene = useCallback(async () => {
    if (socketRef.current === null) throw new Error("Not connected")
    await new Promise<void>((resolve) => {
      sendNow()
      flushedRef.current.push(resolve)
      settleFlushes()
    })
  }, [sendNow, settleFlushes])

  // Deltas wait for SCENE_INIT, or the catch-up would skip edits made while
  // dialing.
  const takeEdits = useCallback(
    (elements: readonly OrderedExcalidrawElement[]) => {
      if (canvasReadyRef.current) deliveryRef.current.changed(elements)
      if (!sceneInitializedRef.current) return
      const broadcaster = broadcasterRef.current
      if (
        waitingRef.current ||
        (paceRef.current.wait() > 0 && broadcaster.hasMoved(elements))
      ) {
        waitingRef.current = elements
        sendWaiting()
        return
      }
      const delta = broadcaster.delta(elements)
      if (!delta) return
      sendScene(delta, true)
      // Also if nothing went out: the check must not rely on what did.
      queueFullSync()
    },
    [sendScene, queueFullSync, sendWaiting],
  )
  takeEditsRef.current = takeEdits

  const onChange = useCallback(
    (
      elements: readonly OrderedExcalidrawElement[],
      _appState: unknown,
      files: BinaryFiles,
    ) => {
      uploadPending(elements, files)
      takeEdits(elements)
    },
    [uploadPending, takeEdits],
  )

  /** Restores and reconciles a remote frame, kept out of the undo stack. */
  const applyRemoteScene = useCallback(
    (remote: SceneElement[], isWhole: boolean) => {
      const api = apiRef.current
      if (!api) return null
      // Casts: wire elements are unproven until `restoreElements` validates them.
      const restored = restoreElements(remote as never, null)
      const local = api.getSceneElementsIncludingDeleted()
      // `onChange` lags the scene. After the merge, an edit it hasn't reported
      // yet would pass for part of it and never be sent.
      takeEdits(local)
      // Before the merge, which changes elements in place.
      deliveryRef.current[isWhole ? "joined" : "received"](restored, local)
      const reconciled = reconcileElements(
        local,
        restored as never,
        api.getAppState(),
      )
      deliveryRef.current.merged(reconciled)
      if (waitingRef.current) waitingRef.current = reconciled
      // Before updateScene: it fires onChange synchronously and would echo this merge.
      const behind = broadcasterRef.current.received(remote, reconciled)
      api.updateScene({
        elements: reconciled,
        captureUpdate: CaptureUpdateAction.NEVER,
      })
      // Only these can name an image this tab hasn't seen.
      fetchMissing(remote)
      if (behind) queueFullSync()
      return reconciled
    },
    [fetchMissing, queueFullSync, takeEdits],
  )

  /** Sends what differs. The Room has seen all this tab sent before the check. */
  const answerCheck = useCallback(
    (difference: SceneDifference) => {
      if (checkTimerRef.current !== null) clearTimeout(checkTimerRef.current)
      checkTimerRef.current = null
      const elements = apiRef.current?.getSceneElementsIncludingDeleted()
      if (!elements) return
      // An edit `onChange` has yet to report would go out here unnoticed.
      takeEdits(elements)
      const differs = differsIn(difference)
      const needed = broadcasterRef.current.full(
        elements,
        (element) => deliveryRef.current.isOwed(element) || differs(element),
      )
      // What went out may be lost too, or refused, so not forever.
      if (sendScene(needed) && recheckRef.current-- > 0) queueCheck()
    },
    [sendScene, takeEdits, queueCheck],
  )

  const applyToCanvas = useCallback(
    (message: CanvasMessage) => {
      switch (message.type) {
        case "FOLLOWED_BY":
        case "USER_VISIBLE_SCENE_BOUNDS":
          followRef.current.handleServerMessage(message)
          return

        case "SCENE_INIT": {
          const merged = applyRemoteScene(message.payload.elements, true)
          if (!merged) return
          sceneInitializedRef.current = true
          if (sendScene(broadcasterRef.current.catchUp(merged))) queueFullSync()
          return
        }

        case "SCENE_UPDATE":
          applyRemoteScene(message.payload.elements, false)
          return

        default:
          return message satisfies never
      }
    },
    [applyRemoteScene, sendScene, queueFullSync],
  )

  useEffect(() => {
    if (!excalidrawAPI) return
    const unsubscribe = excalidrawAPI.onEvent("editor:initialize", () => {
      canvasReadyRef.current = true
      deliveryRef.current.open(excalidrawAPI.getSceneElementsIncludingDeleted())
      pushCollaborators()
      for (const message of heldRef.current.splice(0)) applyToCanvas(message)
    })
    return () => {
      unsubscribe()
      canvasReadyRef.current = false
    }
  }, [excalidrawAPI, pushCollaborators, applyToCanvas])

  /** Runs on every close: the room may have restarted, so "seen" state is stale. */
  const forgetConnection = useCallback(() => {
    selfConnectionIdRef.current = null
    setSelfConnectionId(null)
    pointersRef.current.clear()
    selectionRef.current.ids = null
    heldRef.current = []
    setRoster([])
    followRef.current.reset()
    if (fullSyncTimerRef.current !== null) {
      clearTimeout(fullSyncTimerRef.current)
      fullSyncTimerRef.current = null
    }
    if (checkTimerRef.current !== null) {
      clearTimeout(checkTimerRef.current)
      checkTimerRef.current = null
    }
    if (holdTimerRef.current !== null) clearTimeout(holdTimerRef.current)
    holdTimerRef.current = null
    // Still on the canvas, so the rejoin's catch-up has them.
    waitingRef.current = null
    paceRef.current = createSendPace()
    broadcasterRef.current = createSceneBroadcaster()
    deliveryRef.current.disconnected()
    sceneInitializedRef.current = false
  }, [setRoster])

  useEffect(() => {
    if (!room) return

    // Shared across dials so the wait grows over a whole outage.
    const backoff = createReconnectBackoff()
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let disposed = false
    let beat: Heartbeat | null = null
    let everJoined = false
    // Dials in a row that brought no scene.
    let misses = 0
    let digestWorked = false
    let digestFailed = false

    /** The live elements, copied, as the canvas changes its own in place. */
    const liveCopies = (): SceneElement[] => {
      const elements: readonly SceneElement[] | null | undefined =
        canvasReadyRef.current
          ? apiRef.current?.getSceneElementsIncludingDeleted()
          : openedWithRef.current
      return (elements ?? []).flatMap((element) =>
        element.isDeleted ? [] : [{ ...element }],
      )
    }

    const connect = () => {
      // A proxy may refuse the longer URL, so some dials go without: the one
      // after a first miss, and now and then in a long outage.
      const sendsDigest =
        !digestFailed && (misses === 0 || (digestWorked && misses % 8 !== 0))
      misses++
      let held = sendsDigest ? liveCopies() : []
      const socket = new WebSocket(
        roomSocketUrl(
          room,
          window.location,
          held.length > 0 ? digestScene(held).buckets : null,
        ),
      )
      socketRef.current = socket
      beat = createHeartbeat({
        ping: () => send({ type: "PING", payload: {} }),
        // Died without a FIN. The browser waits up to a minute for the other
        // side before it fires `close`, so don't.
        onSilent: () => rejoin(),
      })
      const ownBeat = beat
      // From the dial on: on a dead network that hangs too.
      ownBeat.start()

      const disconnected = () => {
        ownBeat.stop()
        socketRef.current = null
        forgetConnection()
      }
      const rejoin = () => {
        disconnected()
        redial(0)
        socket.close()
      }
      const redial = (delay: number) => {
        // Still full, as far as anyone knows, until a join lands.
        setConnectionStatus((status) =>
          status === "full" ? status : "reconnecting",
        )
        retryTimer = setTimeout(connect, delay)
      }

      socket.addEventListener("open", () => {
        // A slow dial doesn't count against the open socket.
        ownBeat.stop()
        ownBeat.start()
        send({ type: "KEEPS_SELECTIONS", payload: {} })
        const name = nameRef.current
        if (name !== null) send({ type: "JOIN", payload: { name } })
      })

      socket.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return
        const message = parseServerMessage(event.data)
        if (!message) return

        if (message.type === "SCENE_INIT") {
          const { elements, same, digest } = message.payload
          if (same && digest !== undefined) {
            const scene = withHeld({ elements, same, digest }, held)
            if (!scene) {
              digestFailed = true
              rejoin()
              return
            }
            message.payload = { elements: scene }
          }
          misses = 0
          if (held.length > 0) digestWorked = true
          held = []
        }

        switch (message.type) {
          case "PONG":
            ownBeat.acknowledge()
            return

          case "SCENE_ACK":
            deliveryRef.current.acknowledged(message.payload.seq)
            paceRef.current.acknowledged(message.payload.seq)
            sendWaiting()
            settleFlushes()
            return

          case "SCENE_CHECKED":
            answerCheck(message.payload)
            return

          case "SELECTION_ACK":
            if (message.payload.seq === selectionRef.current.seq)
              selectionRef.current.acknowledged = true
            return

          case "ROOM_JOINED": {
            const { connectionId, participants, canEdit } = message.payload
            // Not on `open`: a server that accepts and then drops the socket
            // must not reset the backoff.
            backoff.reset()
            everJoined = true
            setConnectionStatus("connected")
            setUnsaved(false)
            selfConnectionIdRef.current = connectionId
            setSelfConnectionId(connectionId)
            setRoster(participants)
            setCanEdit(canEdit)
            const isGuest = participants.some(
              (p) => p.connectionId === connectionId && p.isGuest,
            )
            if (!isGuest) wasMemberRef.current = true
            setLostSession(isGuest && wasMemberRef.current)
            return
          }

          case "PARTICIPANTS":
            setRoster(message.payload.participants)
            return

          case "MOUSE_LOCATION": {
            const { connectionId, ...pointer } = message.payload
            pointersRef.current.set(connectionId, {
              ...pointer,
              selectedElementIds:
                pointer.selectedElementIds ??
                pointersRef.current.get(connectionId)?.selectedElementIds,
            })
            queueCollaborators()
            return
          }

          default:
            if (!canvasReadyRef.current) heldRef.current.push(message)
            else {
              applyToCanvas(message)
              settleFlushes()
            }
        }
      })

      socket.addEventListener("close", (event: CloseEvent) => {
        // Closes are async: an old socket's close can land after a new one joined.
        if (disposed || socketRef.current !== socket) return
        disconnected()

        if (event.code === ROOM_FULL_CLOSE_CODE) {
          // A tab that was in keeps its canvas and the edits on it.
          if (!everJoined && onRoomFullRef.current) {
            onRoomFullRef.current()
            return
          }
          setConnectionStatus("full")
        }
        if (event.code === SIGNED_OUT_CLOSE_CODE) {
          setConnectionStatus("signed-out")
          return
        }
        if (event.code === LINK_DEAD_CLOSE_CODE) {
          onLinkDeadRef.current(null)
          return
        }
        if (event.code === DRAWING_TRASHED_CLOSE_CODE) {
          onLinkDeadRef.current(event.reason || null)
          return
        }
        if (event.code === SCENE_UNREADABLE_CLOSE_CODE) {
          onSceneUnreadableRef.current()
          return
        }

        redial(backoff.next())
      })
      // A close always follows; this only silences the console.
      socket.addEventListener("error", () => {})
    }

    connect()

    return () => {
      disposed = true
      if (retryTimer !== null) clearTimeout(retryTimer)
      beat?.stop()
      sendNow()
      socketRef.current?.close()
      socketRef.current = null
      participantsRef.current = []
      forgetConnection()
      // A stopped share must not leave "Reconnecting…" up.
      setConnectionStatus("connecting")
    }
  }, [
    room,
    send,
    setRoster,
    queueCollaborators,
    applyToCanvas,
    answerCheck,
    forgetConnection,
    settleFlushes,
    sendNow,
    sendWaiting,
  ])

  // Held edits don't outlive a gesture, or wait in a tab that may be closed or
  // frozen. `beforeunload`: its prompt stops this tab's timers.
  useEffect(() => {
    if (!room) return
    // Excalidraw reports what the release changed after this event.
    const onPointerUp = () => setTimeout(sendNow)
    window.addEventListener("pointerup", onPointerUp)
    window.addEventListener("blur", sendNow)
    window.addEventListener("beforeunload", sendNow)
    window.addEventListener("pagehide", sendNow)
    document.addEventListener("visibilitychange", sendNow)
    return () => {
      window.removeEventListener("pointerup", onPointerUp)
      window.removeEventListener("blur", sendNow)
      window.removeEventListener("beforeunload", sendNow)
      window.removeEventListener("pagehide", sendNow)
      document.removeEventListener("visibilitychange", sendNow)
    }
  }, [room, sendNow])

  // Polled, as edits and answers come too often for React state.
  useEffect(() => {
    if (!room) return
    const timer = setInterval(
      () => setUnsaved(deliveryRef.current.isLate(waitingRef.current !== null)),
      UNSAVED_CHECK_MS,
    )
    return () => {
      clearInterval(timer)
      setUnsaved(false)
    }
  }, [room])

  // Re-announces a guest rename while the socket is open.
  useEffect(() => {
    if (name !== null) send({ type: "JOIN", payload: { name } })
  }, [name, send])

  const allowCursor = useRef(createDroppableThrottle(CURSOR_INTERVAL_MS))
  const onPointerUpdate = useCallback(
    (move: PointerMove) => {
      const socket = socketRef.current
      if (socket?.readyState !== WebSocket.OPEN) return
      if (isBackedUp()) return
      if (!allowCursor.current()) return
      const ids = apiRef.current?.getAppState().selectedElementIds
      // The canvas keeps the same object until the selection changes.
      if (ids !== selectionRef.current.ids)
        selectionRef.current = {
          ids,
          seq: selectionRef.current.seq + 1,
          acknowledged: false,
        }
      const { seq, acknowledged } = selectionRef.current
      const cursor = { pointer: move.pointer, button: move.button }
      send({
        type: "MOUSE_LOCATION",
        payload: acknowledged
          ? cursor
          : { ...cursor, selectedElementIds: ids ?? {}, selectionSeq: seq },
      })
    },
    [send, isBackedUp],
  )

  const others = useMemo(
    () => participants.filter((p) => p.connectionId !== selfConnectionId),
    [participants, selfConnectionId],
  )
  // Null until the join lands.
  const self = useMemo(
    () => participants.find((p) => p.connectionId === selfConnectionId) ?? null,
    [participants, selfConnectionId],
  )

  // Null as soon as the followed person leaves the roster.
  const followedParticipant = useMemo(
    () =>
      others.find((p) => p.connectionId === follow.followedConnectionId) ??
      null,
    [others, follow.followedConnectionId],
  )
  // The canvas reports a pan or zoom that ends the follow only while it has this.
  const userToFollow = useMemo<UserToFollow | null>(
    () =>
      followedParticipant && {
        socketId: followedParticipant.connectionId as SocketId,
        username: followedParticipant.name,
      },
    [followedParticipant],
  )

  const shutOut =
    connectionStatus === "full" || connectionStatus === "signed-out"
  const { onScrollChange, toggleFollow, stopFollowing } = follow
  // Stable, so the canvas's memoized chrome can depend on it.
  return useMemo(
    () => ({
      self,
      others,
      connectionStatus,
      /** No seat or no session, so the canvas is read-only. */
      shutOut,
      /** Null until the first join. Stays true while shut out. */
      canEdit,
      /** The session ended, and an open link let this tab back in as a guest. */
      lostSession,
      /** For the status: `isUnsaved`, once the Room's answer is late. */
      unsaved,
      isUnsaved,
      saving,
      flushScene,
      onChange,
      onPointerUpdate,
      followedParticipant,
      userToFollow,
      onScrollChange,
      toggleFollow,
      stopFollowing,
      flushUploads,
      imagesLoaded,
    }),
    [
      self,
      others,
      connectionStatus,
      shutOut,
      canEdit,
      lostSession,
      unsaved,
      isUnsaved,
      saving,
      flushScene,
      onChange,
      onPointerUpdate,
      followedParticipant,
      userToFollow,
      onScrollChange,
      toggleFollow,
      stopFollowing,
      flushUploads,
      imagesLoaded,
    ],
  )
}
