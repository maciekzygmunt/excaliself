// The Room: who is in a shared drawing and its authoritative scene. Deltas
// merge here first; peers hear the Room's ruling, not the sender's claim.

import { TEAM_SPACE } from "@/db/schema"
import {
  type AccessRow,
  canEdit,
  canSee,
  isSharedSpace,
  type MemberSpaces,
} from "@/features/spaces/access"
import {
  SERVER_RESTART_CLOSE_CODE,
  SERVER_RESTART_CLOSE_REASON,
} from "@/lib/socket/shutdown"
import { utf8ByteLength } from "./frame-cap"
import { guestNameForConnection, pickParticipantColor } from "./identity"
import type {
  ClientMessage,
  Participant,
  SceneElement,
  ServerMessage,
} from "./protocol"
import {
  DRAWING_TRASHED_CLOSE_CODE,
  LINK_DEAD_CLOSE_CODE,
  LINK_DEAD_CLOSE_REASON,
  parseClientMessage,
  ROOM_TOPIC,
  SCENE_UNREADABLE_CLOSE_CODE,
  SCENE_UNREADABLE_CLOSE_REASON,
} from "./protocol"
import {
  isSameEdit,
  orderByFractionalIndex,
  reconcileElements,
  shouldDiscardRemoteElement,
} from "./reconcile"
import { compareScene } from "./scene-check"
import { withoutHeld } from "./scene-digest"
import type { SaveState, StoredScene } from "./scene-store"
import { isSyncableElement } from "./scene-sync"

/** The slice of a crossws `Peer` the room logic uses. */
export interface RoomPeer {
  /** Random per socket. */
  readonly id: string
  /** Bytes queued for this socket that it has not read yet. */
  readonly bufferedAmount: number
  /** Takes the serialized frame, so one frame to many peers is built once. */
  send(frame: string): void
  /** Never echoes to the sender. */
  publish(topic: string, frame: string): void
  subscribe(topic: string): void
  close(code: number, reason: string): void
}

/** From the upgrade. `userId` and `sessionId` are null for guests. */
export type ParticipantIdentity = {
  userId: string | null
  sessionId: string | null
  displayName: string | null
  /** The member's `users.image`. Null for guests. */
  image: string | null
  /**
   * False on a view-only link, or for a view-only member of the drawing's
   * space: the Room drops this seat's scene edits.
   */
  canEdit: boolean
  /** The member's shared spaces at join time. Empty for guests. */
  spaces: MemberSpaces
}

export type SceneLoader = (roomId: string) => Promise<StoredScene>

export type SceneSaver = (
  roomId: string,
  elements: SceneElement[],
  /** From the load, updated by each save. */
  state: SaveState,
  // After a failed save: what was stored, as someone else may have written it.
) => Promise<SceneElement[] | undefined>

/** Trailing write delay; a crash loses at most this much from the db. */
export const ROOM_FLUSH_INTERVAL_MS = 15_000

/**
 * An empty Room whose write keeps failing backs off to this. It never gives
 * up: the Room holds the only copy of those edits.
 */
export const MAX_FLUSH_RETRY_MS = 2 * 60_000

export type Seat = {
  participant: Participant
  peer: RoomPeer
  /** Kept off `participant`, which goes on the wire. */
  userId: string | null
  /** The session the socket joined with, so revoking it ends the seat. */
  sessionId: string | null
  canEdit: boolean
  /** See ParticipantIdentity.spaces. */
  spaces: MemberSpaces
  /** Last frame time, for the ghost sweep. */
  lastSeenAt: number
  /** Last answered SCENE_CHECK; 0 for none. */
  checkedAt: number
  /** Said KEEPS_SELECTIONS. */
  keepsSelections: boolean
  /** Its last selection that wasn't too large to keep. */
  selection: { ids: Record<string, true>; seq?: number } | null
  /** Someone new hasn't heard its selection, so its next cursor carries it. */
  selectionDue: boolean
}

export type Room = {
  /** The drawing id. */
  id: string
  /** Keyed by connection id. */
  seats: Map<string, Seat>
  /** Follower connection id → followed connection id. */
  follows: Map<string, string>
  /** The reverse of `follows`. A leader with no followers has no entry. */
  followersByLeader: Map<string, Set<string>>
  loaded: Promise<void>
  /** The scene, iterated in scene order. */
  elementsById: Map<string, SceneElement>
  /** The newest version in the scene. */
  maxVersion: number
  /** Serialized size of the scene, for the scene cap. */
  bytes: number
  /** What a save needs besides the elements; null until loaded. */
  saveState: SaveState | null
  /** Cached for the live badge and the reserved seat; null until loaded. */
  access: AccessRow | null
  dirty: boolean
  flushTimer: ReturnType<typeof setTimeout> | null
  /** Writes failed in a row. */
  failedFlushes: number
  /** Writes started or waiting their turn. The Room stays until they end. */
  queuedWrites: number
  /** The write in flight; overlapping flushes chain onto it. */
  flushing: Promise<void>
}

/** One Room per drawing, in-memory per process. */
export type RoomRegistry = {
  rooms: Map<string, Room>
  /** Link removals in progress, including the gap before socket eviction. */
  stoppingLinks: Map<string, number>
  loadScene: SceneLoader
  saveScene: SceneSaver
  /** Injected for the ghost sweep. */
  now: () => number
  /** Set on shutdown: joins are refused from then on. */
  closing: boolean
  /**
   * Goes up whenever access somewhere was taken away or changed, before the
   * seats are checked. A socket whose access was read at an older epoch must
   * read it again before it is seated.
   */
  accessEpoch: number
}

/** The scene as a new array, in scene order. */
export const sceneOf = (room: Room): SceneElement[] => [
  ...room.elementsById.values(),
]

export function createRoomRegistry(
  loadScene: SceneLoader,
  saveScene: SceneSaver,
  now: () => number = () => Date.now(),
): RoomRegistry {
  return {
    rooms: new Map(),
    stoppingLinks: new Map(),
    loadScene,
    saveScene,
    now,
    closing: false,
    accessEpoch: 0,
  }
}

/** Lazy. Concurrent joins share one load promise rather than racing. */
function ensureRoom(registry: RoomRegistry, roomId: string): Room {
  const existing = registry.rooms.get(roomId)
  if (existing) return existing

  const room: Room = {
    id: roomId,
    seats: new Map(),
    follows: new Map(),
    followersByLeader: new Map(),
    loaded: Promise.resolve(),
    elementsById: new Map(),
    maxVersion: 0,
    bytes: 0,
    saveState: null,
    access: null,
    dirty: false,
    flushTimer: null,
    failedFlushes: 0,
    queuedWrites: 0,
    flushing: Promise.resolve(),
  }
  registry.rooms.set(roomId, room)

  // Drops the Room and hangs up on everyone seated while it loaded.
  const abandon = (code: number, reason: string) => {
    if (registry.rooms.get(roomId) === room) registry.rooms.delete(roomId)
    const seats = [...room.seats.values()]
    clearSeats(room)
    for (const { peer } of seats) peer.close(code, reason)
  }

  room.loaded = registry.loadScene(roomId).then(
    (stored) => {
      // Unreadable JSON would open empty and could never be written back, so
      // every edit in it would be lost. No Room at all instead.
      if (!stored.readable)
        return abandon(
          SCENE_UNREADABLE_CLOSE_CODE,
          SCENE_UNREADABLE_CLOSE_REASON,
        )
      for (const element of stored.elements) {
        room.elementsById.set(element.id, element)
        room.maxVersion = Math.max(room.maxVersion, element.version)
      }
      room.bytes = sceneBytes(sceneOf(room))
      room.saveState = stored.saveState
      room.access = stored.access
    },
    (error) => {
      // Clients reconnect into a fresh read.
      console.error(`[collab] could not load scene for room ${roomId}`, error)
      abandon(1011, "Scene unavailable")
    },
  )
  return room
}

function disarmFlush(room: Room) {
  if (room.flushTimer === null) return
  clearTimeout(room.flushTimer)
  room.flushTimer = null
}

/** Drops an empty, written Room. Also runs after writes: a leave can race one. */
function reapIfIdle(registry: RoomRegistry, room: Room) {
  if (room.seats.size > 0 || room.dirty || room.queuedWrites > 0) return
  if (registry.rooms.get(room.id) !== room) return
  disarmFlush(room)
  registry.rooms.delete(room.id)
}

function armFlush(registry: RoomRegistry, room: Room) {
  if (room.flushTimer !== null) return
  // With someone in it, a Room always writes on the normal beat.
  const delay =
    room.seats.size > 0
      ? ROOM_FLUSH_INTERVAL_MS
      : Math.min(
          ROOM_FLUSH_INTERVAL_MS * 2 ** Math.max(0, room.failedFlushes - 1),
          MAX_FLUSH_RETRY_MS,
        )
  room.flushTimer = setTimeout(() => {
    room.flushTimer = null
    void flushRoom(registry, room)
  }, delay)
}

function markDirty(registry: RoomRegistry, room: Room) {
  room.dirty = true
  armFlush(registry, room)
}

/** A failed query's message lists its params, which is the whole scene. */
function errorCode(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined
  if (typeof cause === "object" && cause !== null && "code" in cause)
    return String(cause.code)
  return error instanceof Error ? error.name : String(error)
}

/**
 * Writes now if dirty; resolves once landed. Chained on `flushing`, so two
 * read-modify-writes never race and the older one can't land last.
 */
function flushRoom(registry: RoomRegistry, room: Room): Promise<void> {
  disarmFlush(room)
  const { saveState } = room
  // Only a loaded Room gets dirty, so it has a save state by then.
  if (!room.dirty || !saveState) return room.flushing

  room.dirty = false
  room.queuedWrites++
  room.flushing = room.flushing.then(() =>
    // Read inside the chain, so merges during an earlier write ride along.
    registry.saveScene(room.id, sceneOf(room), saveState).then(
      (stored) => {
        if (stored) adoptStored(room, stored, registry.now())
        room.failedFlushes = 0
        room.queuedWrites--
        reapIfIdle(registry, room)
      },
      (error) => {
        // Still in memory: retry on the throttle. An empty Room stays until it lands.
        console.error(
          `[collab] could not flush room ${room.id}`,
          errorCode(error),
        )
        room.queuedWrites--
        room.failedFlushes++
        // A write waiting behind this one carries the same edits.
        if (room.queuedWrites > 0) return
        room.dirty = true
        armFlush(registry, room)
      },
    ),
  )
  return room.flushing
}

/** Retry a final write before a Private canvas reloads. A failed reload
 * keeps autosave paused instead of starting from the previous scene. */
export async function finishRoomWrite(registry: RoomRegistry, room: Room) {
  await flushRoom(registry, room)
  if (room.dirty || room.queuedWrites)
    throw new Error("Drawing is still saving")
}

/**
 * Shutdown: refuse joins, then end every Room. Edits after the final write
 * are refused, so they stay on the client and are re-sent after the restart.
 */
export async function closeAllRooms(registry: RoomRegistry): Promise<void> {
  registry.closing = true
  await Promise.all(
    [...registry.rooms.keys()].map((roomId) =>
      endRoom(registry, roomId, ({ peer }) =>
        peer.close(SERVER_RESTART_CLOSE_CODE, SERVER_RESTART_CLOSE_REASON),
      ),
    ),
  )
}

/**
 * A seat this far behind, past one full scene still on its way, has stopped
 * reading. Closing it caps what we hold for it.
 */
export const MAX_SEAT_BUFFERED_BYTES = 8 * 1024 * 1024

const frameOf = (message: ServerMessage) => JSON.stringify(message)

const PONG_FRAME = frameOf({ type: "PONG", payload: {} })

/** Fans out to every other seat, then hangs up on seats too far behind. */
function publish(room: Room, peer: RoomPeer, frame: string) {
  peer.publish(ROOM_TOPIC, frame)
  for (const seat of room.seats.values()) closeIfBehind(room, seat.peer)
}

function closeIfBehind(room: Room, peer: RoomPeer) {
  if (peer.bufferedAmount > room.bytes + MAX_SEAT_BUFFERED_BYTES)
    closeToRejoin(peer)
}

function rosterOf(room: Room): Participant[] {
  return [...room.seats.values()].map((seat) => seat.participant)
}

const rosterFrame = (room: Room) =>
  frameOf({ type: "PARTICIPANTS", payload: { participants: rosterOf(room) } })

function broadcastRoster(peer: RoomPeer, room: Room) {
  const frame = rosterFrame(room)
  peer.send(frame)
  publish(room, peer, frame)
}

/**
 * Stops a script holding sockets open, not real sessions. The last seat is
 * for someone who can edit; see `joinRoom`. The default of `LIVE_DRAWING_SEATS`.
 */
export const MAX_ROOM_PARTICIPANTS = 25

/** About 3.5 missed heartbeats. */
export const PARTICIPANT_IDLE_TIMEOUT_MS = 90_000

/** How often `sweepSilentParticipants` runs. */
export const PARTICIPANT_SWEEP_INTERVAL_MS = 30_000

/** Drops seats silent past the timeout; returns their peers to close. */
function forgetSilentParticipants(room: Room, now: number): RoomPeer[] {
  const silent: RoomPeer[] = []
  for (const [connectionId, seat] of room.seats) {
    if (now - seat.lastSeenAt < PARTICIPANT_IDLE_TIMEOUT_MS) continue
    forgetConnection(room, connectionId)
    silent.push(seat.peer)
  }
  return silent
}

/** Matches the ws route's eviction close, so a live client rejoins. */
const closeToRejoin = (peer: RoomPeer) => peer.close(1000, "Rejoin")

/**
 * Ghost seats (a socket that died without a close) would hold a seat, the
 * roster and the live badge. Runs on a timer, so nobody has to join first.
 */
export async function sweepSilentParticipants(
  registry: RoomRegistry,
): Promise<void> {
  const now = registry.now()
  await Promise.all(
    [...registry.rooms.values()].map(async (room) => {
      const silent = forgetSilentParticipants(room, now)
      if (silent.length === 0) return
      await settleAfterForget(registry, room)
      for (const peer of silent) closeToRejoin(peer)
    }),
  )
}

/**
 * After seats were dropped without their own close: last-leave if empty,
 * else the new roster. Sent, not published: the dropped peers can't fan out.
 */
async function settleAfterForget(registry: RoomRegistry, room: Room) {
  if (room.seats.size === 0) {
    await flushRoom(registry, room)
    reapIfIdle(registry, room)
    return
  }
  const frame = rosterFrame(room)
  for (const { peer } of room.seats.values()) peer.send(frame)
}

function clearSeats(room: Room) {
  room.seats.clear()
  room.follows.clear()
  room.followersByLeader.clear()
}

function forgetConnection(room: Room, connectionId: string) {
  room.seats.delete(connectionId)

  const wasFollowing = room.follows.get(connectionId) ?? null
  setFollow(room, connectionId, null)
  for (const follower of followersOf(room, connectionId))
    setFollow(room, follower, null)
  if (wasFollowing) sendFollowedBy(room, wasFollowing)
}

export type RoomJoinResult =
  | { status: "ok" }
  | { status: "full" }
  | { status: "closing" }

export async function joinRoom(
  registry: RoomRegistry,
  roomId: string,
  peer: RoomPeer,
  identity: ParticipantIdentity,
  seats: number = MAX_ROOM_PARTICIPANTS,
  /** The digest of what the tab holds. Null, as from an older tab: nothing. */
  have: string | null = null,
): Promise<RoomJoinResult> {
  // A Room made now would never get its final write.
  if (registry.closing) return { status: "closing" }

  // Before `ensureRoom`, so a refused join creates no Room and no read.
  const existing = registry.rooms.get(roomId)
  if (existing) {
    // Also swept on join, so a full Room never waits on the timer. The
    // joiner's own roster publish tells the others.
    const silent = forgetSilentParticipants(existing, registry.now())
    for (const peer of silent) closeToRejoin(peer)
    // Everyone else stops one short, so guests and view-only members can't
    // lock out one who can edit the drawing (for a Private one, its creator).
    const isEditor =
      identity.userId !== null &&
      existing.access !== null &&
      canEdit(existing.access, {
        id: identity.userId,
        spaces: identity.spaces,
      })
    const cap = isEditor ? seats : seats - 1
    if (existing.seats.size >= cap) {
      // No joiner publish follows, so tell the others here.
      if (silent.length > 0) await settleAfterForget(registry, existing)
      return { status: "full" }
    }
  }

  const room = ensureRoom(registry, roomId)

  const isGuest = identity.userId === null
  const participant: Participant = {
    connectionId: peer.id,
    // A guest wears a pseudonym until its JOIN arrives.
    name: identity.displayName?.trim() || guestNameForConnection(peer.id),
    color: pickParticipantColor(rosterOf(room).map((p) => p.color)),
    isGuest,
    image: identity.image,
  }
  room.seats.set(peer.id, {
    participant,
    peer,
    userId: identity.userId,
    sessionId: identity.sessionId,
    canEdit: identity.canEdit,
    spaces: identity.spaces,
    lastSeenAt: registry.now(),
    checkedAt: 0,
    keepsSelections: false,
    selection: null,
    selectionDue: false,
  })
  // An empty Room's retry may be minutes away; new edits can't wait for it.
  if (room.dirty && room.seats.size === 1) {
    disarmFlush(room)
    armFlush(registry, room)
  }

  peer.subscribe(ROOM_TOPIC)
  // Presence before the scene read, so avatars never wait on the db.
  peer.send(
    frameOf({
      type: "ROOM_JOINED",
      payload: {
        connectionId: peer.id,
        participants: rosterOf(room),
        canEdit: identity.canEdit,
      },
    }),
  )
  publish(room, peer, rosterFrame(room))

  await room.loaded
  if (room.seats.has(peer.id)) {
    // The Room keeps stale tombstones to correct tabs with a pre-delete
    // copy; a joiner never needs them.
    const now = registry.now()
    const elements = sceneOf(room).filter((el) => isSyncableElement(el, now))
    const payload = (have && withoutHeld(elements, have)) || { elements }
    peer.send(frameOf({ type: "SCENE_INIT", payload }))
  }
  return { status: "ok" }
}

const followersOf = (room: Room, followedId: string) => [
  ...(room.followersByLeader.get(followedId) ?? []),
]

/** The one writer of `follows` and its reverse. Null follows nobody. */
function setFollow(room: Room, followerId: string, followed: string | null) {
  const previous = room.follows.get(followerId)
  if (previous !== undefined) {
    const followers = room.followersByLeader.get(previous)
    followers?.delete(followerId)
    if (followers?.size === 0) room.followersByLeader.delete(previous)
  }
  if (followed === null) {
    room.follows.delete(followerId)
    return
  }
  room.follows.set(followerId, followed)
  const followers = room.followersByLeader.get(followed) ?? new Set()
  room.followersByLeader.set(followed, followers.add(followerId))
}

/** Everyone up this peer's follow chain, so a ring A→B→C→A never loops bounds. */
function upstreamOf(room: Room, peerId: string): Set<string> {
  const upstream = new Set<string>()
  let cursor = room.follows.get(peerId)
  while (cursor && !upstream.has(cursor)) {
    upstream.add(cursor)
    cursor = room.follows.get(cursor)
  }
  return upstream
}

/** A peer relays its viewport only while this list is non-empty. */
function sendFollowedBy(room: Room, followedId: string) {
  room.seats.get(followedId)?.peer.send(
    frameOf({
      type: "FOLLOWED_BY",
      payload: { connectionIds: followersOf(room, followedId) },
    }),
  )
}

function setFollowTarget(
  room: Room,
  followerId: string,
  target: string | null,
) {
  // Self or absent targets mean "nobody", so clients can't plant bad entries.
  const followed =
    target && target !== followerId && room.seats.has(target) ? target : null
  const previous = room.follows.get(followerId) ?? null
  if (previous === followed) return

  setFollow(room, followerId, followed)

  if (previous) sendFollowedBy(room, previous)
  if (followed) sendFollowedBy(room, followed)
}

/**
 * Far more edits than one element gets between syncs. A bigger jump could
 * only come from a forged frame that wants to win every later merge. A new
 * id counts from the Room's newest version, as a duplicate keeps its source's.
 */
const MAX_VERSION_JUMP = 2 ** 20

/**
 * Past either cap, a delta that grows the scene is refused whole, unheard.
 * No close: the client would rejoin and resend it. Edits that don't grow
 * the scene still merge.
 */
export const MAX_ROOM_ELEMENTS = 50_000
export const MAX_ROOM_SCENE_BYTES = 20 * 1024 * 1024

/** UTF-8 JSON size per element. Elements are kept by reference, so each is measured once. */
const elementBytes = new WeakMap<SceneElement, number>()

function bytesOf(element: SceneElement): number {
  let bytes = elementBytes.get(element)
  if (bytes === undefined) {
    bytes = utf8ByteLength(JSON.stringify(element))
    elementBytes.set(element, bytes)
  }
  return bytes
}

const sceneBytes = (elements: readonly SceneElement[]) =>
  elements.reduce((total, el) => total + bytesOf(el), 0)

function exceedsLimits(count: number, bytes: number) {
  return count > MAX_ROOM_ELEMENTS || bytes > MAX_ROOM_SCENE_BYTES
}

/** Use the same byte accounting and growth exception as live edits. */
export function exceedsRoomLimits(
  before: readonly SceneElement[],
  after: readonly SceneElement[],
) {
  const bytes = sceneBytes(after)
  return (
    exceedsLimits(after.length, bytes) &&
    (after.length > before.length || bytes > sceneBytes(before))
  )
}

/**
 * Merges a delta; others get what changed, the sender only its corrections.
 * Costs the delta's size, unless it adds or moves an element: only then is
 * the whole scene put in order. Stale tombstones go only to a sender who can
 * open the drawing: others never got them, and a guest must not read older
 * deletions. Returns whether the scene changed, or null if it was refused.
 */
function applySceneUpdate(
  room: Room,
  peer: RoomPeer,
  delta: SceneElement[],
  now: number,
): boolean | null {
  const scene = room.elementsById
  const changes: SceneElement[] = []
  const corrections: SceneElement[] = []
  const seen = new Set<string>()
  let bytes = room.bytes
  let added = 0
  let reordered = false
  for (const element of delta) {
    const before = scene.get(element.id)
    if (
      element.version >
      (before?.version ?? room.maxVersion) + MAX_VERSION_JUMP
    )
      continue
    // The first copy in a frame counts.
    if (seen.has(element.id)) continue
    seen.add(element.id)
    if (!before) {
      added++
      reordered = true
    } else if (isSameEdit(before, element)) continue
    else if (shouldDiscardRemoteElement({}, before, element)) {
      corrections.push(before)
      continue
    } else if (before.index !== element.index) reordered = true
    changes.push(element)
    bytes += bytesOf(element) - (before ? bytesOf(before) : 0)
  }

  const count = scene.size + added
  const grows = added > 0 || bytes > room.bytes
  if (grows && exceedsLimits(count, bytes)) return null

  // Replacing a value keeps its place in the Map.
  for (const element of changes) {
    scene.set(element.id, element)
    room.maxVersion = Math.max(room.maxVersion, element.version)
  }
  room.bytes = bytes
  if (reordered) {
    const ordered = orderByFractionalIndex(sceneOf(room))
    room.elementsById = new Map(ordered.map((el) => [el.id, el]))
  }

  const published = changes.filter((el) => isSyncableElement(el, now))
  if (published.length) publish(room, peer, frameOf(sceneUpdate(published)))
  const seat = room.seats.get(peer.id)
  const seesStale = seat !== undefined && seatCanSee(seat, room.access)
  const corrected = seesStale
    ? corrections
    : corrections.filter((el) => isSyncableElement(el, now))
  if (corrected.length) {
    peer.send(frameOf(sceneUpdate(corrected)))
    closeIfBehind(room, peer)
  }

  return changes.length > 0
}

/**
 * Takes in what someone else stored between a failed write and its retry, so
 * the next write can't put the older copies back, and shows it to every seat.
 */
function adoptStored(room: Room, stored: SceneElement[], now: number) {
  const newer = stored.filter((element) => {
    const mine = room.elementsById.get(element.id)
    return !mine || shouldDiscardRemoteElement({}, element, mine)
  })
  if (newer.length === 0) return
  // In the order the save merged them, so both hold the same layers.
  const merged = reconcileElements(newer, sceneOf(room), {})
  room.elementsById = new Map(merged.map((el) => [el.id, el]))
  for (const { version } of newer)
    room.maxVersion = Math.max(room.maxVersion, version)
  room.bytes = sceneBytes(merged)
  const shown = newer.filter((el) => isSyncableElement(el, now))
  const frame = frameOf(sceneUpdate(shown))
  for (const { peer } of room.seats.values()) peer.send(frame)
}

const sceneUpdate = (elements: SceneElement[]): ServerMessage => ({
  type: "SCENE_UPDATE",
  payload: { elements },
})

/**
 * A cursor frame larger than this (some 35,000 selected elements) is relayed,
 * but its selection isn't kept or acknowledged, which caps a seat's memory.
 */
export const MAX_KEPT_SELECTION_LENGTH = 1024 * 1024

/**
 * Relays a cursor, with the selection only if someone may not have it. One tab
 * that doesn't keep selections makes every cursor carry it.
 */
function relayCursor(
  room: Room,
  seat: Seat,
  payload: Extract<ClientMessage, { type: "MOUSE_LOCATION" }>["payload"],
  keep: boolean,
) {
  const { selectedElementIds: ids, selectionSeq: seq, ...cursor } = payload
  const isKnown =
    ids === undefined || (seq !== undefined && seq === seat.selection?.seq)
  if (ids && keep) {
    seat.selection = { ids, seq }
    if (seq !== undefined)
      seat.peer.send(frameOf({ type: "SELECTION_ACK", payload: { seq } }))
  }

  const carriesSelection =
    !isKnown ||
    seat.selectionDue ||
    [...room.seats.values()].some((other) => !other.keepsSelections)
  seat.selectionDue = false
  publish(
    room,
    seat.peer,
    frameOf({
      type: "MOUSE_LOCATION",
      payload: {
        ...cursor,
        selectedElementIds: carriesSelection
          ? (ids ?? seat.selection?.ids)
          : undefined,
        connectionId: seat.peer.id,
      },
    }),
  )
}

/** A tab checks every 20 seconds at most; each one costs a pass over the scene. */
export const MIN_CHECK_GAP_MS = 5_000

/** `evicted`: the seat is gone, so the transport must close to make it rejoin. */
export type FrameOutcome = "ok" | "evicted"

export async function receiveFromPeer(
  registry: RoomRegistry,
  roomId: string,
  peer: RoomPeer,
  raw: string,
): Promise<FrameOutcome> {
  const message = parseClientMessage(raw)
  if (!message) return "ok"

  const room = registry.rooms.get(roomId)
  // Not an eviction: the close hook tidies this up.
  if (!room) return "ok"

  const seat = room.seats.get(peer.id)
  if (!seat) return "evicted"

  // Any frame is proof of life.
  seat.lastSeenAt = registry.now()

  switch (message.type) {
    case "PING":
      // Only seated peers get a PONG, so an evicted client never looks healthy.
      peer.send(PONG_FRAME)
      return "ok"

    case "JOIN": {
      // Only guests name themselves.
      const { participant } = seat
      if (!participant.isGuest || participant.name === message.payload.name)
        return "ok"
      seat.participant = { ...participant, name: message.payload.name }
      broadcastRoster(peer, room)
      return "ok"
    }

    case "USER_FOLLOW":
      setFollowTarget(room, peer.id, message.payload.followedConnectionId)
      return "ok"

    case "USER_VISIBLE_SCENE_BOUNDS": {
      const followers = followersOf(room, peer.id)
      if (followers.length === 0) return "ok"
      const upstream = upstreamOf(room, peer.id)
      const frame = frameOf({
        type: "USER_VISIBLE_SCENE_BOUNDS",
        payload: { connectionId: peer.id, bounds: message.payload.bounds },
      })
      for (const followerId of followers) {
        if (upstream.has(followerId)) continue
        room.seats.get(followerId)?.peer.send(frame)
      }
      return "ok"
    }

    case "SCENE_UPDATE": {
      // Wait for the stored scene, or the merge would drop it.
      await room.loaded
      if (!room.seats.has(peer.id)) return "evicted"
      // A view-only seat watches; its edits never reach the scene.
      if (!room.seats.get(peer.id)?.canEdit) return "ok"
      const { elements, seq } = message.payload
      const changed = applySceneUpdate(room, peer, elements, registry.now())
      if (changed) markDirty(registry, room)
      if (changed !== null && seq !== undefined)
        peer.send(frameOf({ type: "SCENE_ACK", payload: { seq } }))
      return "ok"
    }

    case "KEEPS_SELECTIONS":
      seat.keepsSelections = true
      for (const other of room.seats.values()) other.selectionDue = true
      return "ok"

    case "SCENE_CHECK": {
      await room.loaded
      if (!room.seats.has(peer.id)) return "evicted"
      const now = registry.now()
      if (now - seat.checkedAt < MIN_CHECK_GAP_MS) return "ok"
      seat.checkedAt = now
      peer.send(
        frameOf({
          type: "SCENE_CHECKED",
          payload: compareScene(message.payload.hashes, sceneOf(room), now),
        }),
      )
      closeIfBehind(room, peer)
      return "ok"
    }

    case "MOUSE_LOCATION":
      relayCursor(
        room,
        seat,
        message.payload,
        raw.length <= MAX_KEPT_SELECTION_LENGTH,
      )
      return "ok"

    default:
      return message satisfies never
  }
}

export async function leaveRoom(
  registry: RoomRegistry,
  roomId: string,
  peer: RoomPeer,
) {
  const room = registry.rooms.get(roomId)
  if (!room?.seats.has(peer.id)) return
  forgetConnection(room, peer.id)

  // Last one out writes first. `reapIfIdle` keeps the Room on a rejoin or retry.
  if (room.seats.size === 0) {
    await flushRoom(registry, room)
    reapIfIdle(registry, room)
    return
  }
  publish(room, peer, rosterFrame(room))
}

// --- link lifecycle ---
// Everything below runs after its change is committed, and raises
// `accessEpoch` first, even with no Room open: a socket still in its
// handshake read the old access and has no seat to find yet.

const closeAsDead = (peer: RoomPeer) =>
  peer.close(LINK_DEAD_CLOSE_CODE, LINK_DEAD_CLOSE_REASON)

/**
 * Stop, regenerate and member deletion end here: freeze, write, then hang up.
 * The awaited write lets the owner resume autosave once the mutation resolves.
 */
export function terminateRoom(
  registry: RoomRegistry,
  roomId: string,
): Promise<void> {
  return endRoom(registry, roomId, ({ peer }) => closeAsDead(peer))
}

/** Close reasons are capped at 123 UTF-8 bytes. */
const MAX_CLOSE_REASON_BYTES = 123

/** Cuts whole code points, so a long name never splits a character. */
function toCloseReason(text: string): string {
  const encoder = new TextEncoder()
  let reason = ""
  let bytes = 0
  for (const char of text) {
    bytes += encoder.encode(char).length
    if (bytes > MAX_CLOSE_REASON_BYTES) break
    reason += char
  }
  return reason
}

/**
 * The drawing was trashed: ends its Room like `terminateRoom`. Members who can
 * see the drawing learn who trashed it; everyone else gets the dead-link close,
 * so nothing reaches a guest.
 */
export function trashRoom(
  registry: RoomRegistry,
  roomId: string,
  trasher: { userId: string; name: string },
): Promise<void> {
  const reason = toCloseReason(trasher.name)
  return endRoom(registry, roomId, (seat, access) => {
    const { peer, userId } = seat
    if (!seatCanSee(seat, access)) return closeAsDead(peer)
    // The trasher's own tabs need no name.
    peer.close(
      DRAWING_TRASHED_CLOSE_CODE,
      userId === trasher.userId ? "" : reason,
    )
  })
}

/**
 * A Share link stopped or regenerated. A Private drawing's Room ends with it;
 * a shared drawing's Room needs no link, so only the space's members stay.
 */
export async function endLinkRoom(
  registry: RoomRegistry,
  roomId: string,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return
  // `access` is read once the scene has loaded.
  await room.loaded
  const { access } = room
  if (access && isSharedSpace(access.space))
    return evictSeats(
      registry,
      room,
      (seat) =>
        !seatCanSee(seat, access) ||
        // A view-only member who could edit through the link.
        (seat.canEdit && !seatCanEdit(seat, access)),
    )
  return terminateRoom(registry, roomId)
}

/**
 * The drawing moved to a shared space. Its Room, if live, keeps guests and
 * the space's members; the cached access changes, so the Live badge, the
 * seat cap and later link changes treat it as shared. Members outside the
 * space, who came in by a members link, rejoin and are refused. Members whose
 * seat is read-only, or who can only view the new space, rejoin too, so every
 * seat gets the new space's permission.
 */
export async function moveRoomToSpace(
  registry: RoomRegistry,
  roomId: string,
  space: string,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return
  await room.loaded
  if (!room.access) return
  const access = { ...room.access, space }
  room.access = access
  await evictSeats(
    registry,
    room,
    (seat) =>
      seat.userId !== null && (!seat.canEdit || !seatCanEdit(seat, access)),
    closeToRejoin,
  )
}

/**
 * The live scene of a drawing's Room, newer than the stored one. Null when no
 * Room is open, or when it failed to load: that drops it from the registry.
 */
export async function roomElements(
  registry: RoomRegistry,
  roomId: string,
): Promise<SceneElement[] | null> {
  const room = registry.rooms.get(roomId)
  if (!room) return null
  await room.loaded
  return registry.rooms.get(roomId) === room ? sceneOf(room) : null
}

/** Whether a seat's member can open the drawing; never true for a guest. */
const seatCanSee = (seat: Seat, access: AccessRow | null): boolean =>
  seat.userId !== null &&
  access !== null &&
  canSee(access, { id: seat.userId, spaces: seat.spaces })

/** Whether they can edit it without a Share link; never true for a guest. */
const seatCanEdit = (seat: Seat, access: AccessRow | null): boolean =>
  seat.userId !== null &&
  access !== null &&
  canEdit(access, { id: seat.userId, spaces: seat.spaces })

/** Freeze, write, then hang up each seat with `hangUp`. */
async function endRoom(
  registry: RoomRegistry,
  roomId: string,
  hangUp: (seat: Seat, access: AccessRow | null) => void,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return

  // Queue behind edits still waiting on the load, so the flush carries them.
  await room.loaded

  // Clear seats before the flush: that freezes the scene the write sees.
  // Peers are captured first, so their close hooks find nothing to flush.
  const seats = [...room.seats.values()]
  clearSeats(room)

  await flushRoom(registry, room)
  reapIfIdle(registry, room)

  for (const seat of seats) hangUp(seat, room.access)
}

/**
 * Closes the sockets a link that tightens to members no longer admits:
 * guests, and members outside Team who can't open the drawing. Reads
 * `seat.userId` from the upgrade, never the wire-facing `isGuest`.
 */
export async function evictNonMembers(
  registry: RoomRegistry,
  roomId: string,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return

  // As in `terminateRoom`: let queued strokes merge first.
  await room.loaded

  const { access } = room
  await evictSeats(
    registry,
    room,
    (seat) => !seat.spaces.has(TEAM_SPACE) && !seatCanSee(seat, access),
  )
}

/**
 * A link's permission changed: its visitors rejoin, and the join reads the
 * new one. Members who can edit the drawing without it keep their seats.
 */
export async function rejoinLinkVisitors(
  registry: RoomRegistry,
  roomId: string,
): Promise<void> {
  registry.accessEpoch++
  const room = registry.rooms.get(roomId)
  if (!room) return
  await room.loaded
  const { access } = room
  await evictSeats(
    registry,
    room,
    (seat) => !seatCanEdit(seat, access),
    closeToRejoin,
  )
}

/**
 * A member was deleted: closes their seats in every Room at once. Their
 * queued frames then find no seat, so nothing they send is merged.
 */
export async function evictUser(
  registry: RoomRegistry,
  userId: string,
): Promise<void> {
  registry.accessEpoch++
  await Promise.all(
    [...registry.rooms.values()].map((room) =>
      evictSeats(registry, room, (seat) => seat.userId === userId),
    ),
  )
}

/**
 * A member joined or left a shared space, or their permission in one changed:
 * closes all their seats. Each rejoin reads their spaces again, so no seat keeps a stale copy or permission.
 */
export async function rejoinUser(
  registry: RoomRegistry,
  userId: string,
): Promise<void> {
  registry.accessEpoch++
  await Promise.all(
    [...registry.rooms.values()].map((room) =>
      evictSeats(
        registry,
        room,
        (seat) => seat.userId === userId,
        closeToRejoin,
      ),
    ),
  )
}

/**
 * Sessions ended: closes the seats that joined with them. They rejoin, and
 * the join checks the session again.
 */
export async function evictSessions(
  registry: RoomRegistry,
  sessionIds: ReadonlySet<string>,
): Promise<void> {
  registry.accessEpoch++
  await Promise.all(
    [...registry.rooms.values()].map((room) =>
      evictSeats(
        registry,
        room,
        (seat) => seat.sessionId !== null && sessionIds.has(seat.sessionId),
        closeToRejoin,
      ),
    ),
  )
}

/** Drops the picked seats, settles the Room, then hangs up on them. */
async function evictSeats(
  registry: RoomRegistry,
  room: Room,
  pick: (seat: Seat) => boolean,
  hangUp: (peer: RoomPeer) => void = closeAsDead,
) {
  const evicted: RoomPeer[] = []
  for (const [connectionId, seat] of [...room.seats]) {
    if (!pick(seat)) continue
    forgetConnection(room, connectionId)
    evicted.push(seat.peer)
  }
  if (evicted.length === 0) return

  await settleAfterForget(registry, room)
  for (const peer of evicted) hangUp(peer)
}
