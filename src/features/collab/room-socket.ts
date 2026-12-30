// The room websocket, shared by both entries under `server/routes/ws/`: a
// Share link's token and a Team Drawing's id. Thin on purpose.

import { defineWebSocketHandler } from "nitro"
import { env } from "@/env"
import {
  exceedsFrameCap,
  FRAME_TOO_LARGE_CLOSE_CODE,
} from "@/features/collab/frame-cap"
import {
  createInboundBudget,
  type InboundBudget,
} from "@/features/collab/inbound-budget"
import {
  LINK_DEAD_CLOSE_CODE,
  LINK_DEAD_CLOSE_REASON,
  ROOM_FULL_CLOSE_CODE,
} from "@/features/collab/protocol"
import { rooms } from "@/features/collab/room-registry"
import type { ParticipantIdentity, Room } from "@/features/collab/room-session"
import {
  joinRoom,
  leaveRoom,
  receiveFromPeer,
} from "@/features/collab/room-session"
import type { RoomJoin } from "@/features/collab/room-token"
import { listUpdates } from "@/features/list-updates/hub"
import { notifySpaces } from "@/features/list-updates/notify"
import {
  LIVE_CHANGED,
  SIGNED_OUT_CLOSE_CODE,
} from "@/features/list-updates/protocol"
import { spendFailedTokenLookup } from "@/features/shares/token-rate-limit"
import { socketIpOf } from "@/lib/client-ip"
import { fromOwnOrigin } from "@/lib/same-origin"
import {
  SERVER_RESTART_CLOSE_CODE,
  SERVER_RESTART_CLOSE_REASON,
} from "@/lib/socket/shutdown"

/** Keyed by drawing, not crossws's default pathname, so a new token keeps the room. */
const namespaceFor = (roomId: string) => `room:${roomId}`

/**
 * Nitro's route params don't reach ws hooks. Tokens are hex and drawing ids
 * UUIDs, so no decoding.
 */
export const lastPathSegment = (request: Request) =>
  new URL(request.url).pathname.split("/").pop() || ""

/** Per socket; dies with its peer. */
const budgets = new WeakMap<object, InboundBudget>()

/** Per socket: settles once it is seated or refused. Its other hooks wait for it. */
const seatings = new WeakMap<object, Promise<unknown>>()

function roomContextOf(peer: { context: Record<string, unknown> }) {
  const { roomId, identity, accessEpoch } = peer.context as Partial<{
    roomId: string
    identity: ParticipantIdentity
    /** The registry's epoch before `identity` was read. */
    accessEpoch: number
  }>
  return roomId && identity ? { roomId, identity, accessEpoch } : null
}

/** Both codes are final: the client stops dialing. */
const refuse = (
  peer: { close: (code: number, reason: string) => void },
  signedOut: boolean,
) =>
  signedOut
    ? peer.close(SIGNED_OUT_CLOSE_CODE, "Signed out")
    : peer.close(LINK_DEAD_CLOSE_CODE, LINK_DEAD_CLOSE_REASON)

/** Per seated socket. A Room ended by the server leaves the registry before its sockets close. */
const seatedIn = new WeakMap<object, Room>()

/** Tells the tabs that show this Room's live badge. */
function announceLive({ access }: Room) {
  if (!access) return
  if (access.createdBy)
    notifySpaces(access.createdBy, [access.space], LIVE_CHANGED)
  else listUpdates.notify(LIVE_CHANGED)
}

/**
 * `resolve` admits or refuses a socket, and refuses every failure alike. It
 * runs on the upgrade, and again before the socket is seated if anyone's
 * access changed in between. `limitFailures` puts the entry under the
 * token-guessing budget; by-id joins need a session, so guessing ids gains
 * nothing and their refusals must not block share links.
 */
export const defineRoomSocket = (
  resolve: (request: Request) => Promise<RoomJoin>,
  { limitFailures }: { limitFailures: boolean },
) =>
  defineWebSocketHandler({
    async upgrade(request) {
      // Refused like a dead link (see below), and not a token guess.
      if (!fromOwnOrigin(request)) return

      // Read before the access, so a change during the read is noticed.
      const { accessEpoch } = rooms
      // Runs on every (re)connect, so link changes apply on the next join.
      const join = await resolve(request)
      if (join.status !== "ok") {
        if (
          limitFailures &&
          !spendFailedTokenLookup({
            headers: request.headers,
            socketIp: socketIpOf(request),
          })
        )
          throw new Response("Too Many Requests", { status: 429 })
        // Accept and close in `open`: a refused handshake is an opaque 1006
        // the client can't tell from an outage, so it would retry forever.
        return join.status === "signin"
          ? { context: { signedOut: true } }
          : undefined
      }

      return {
        namespace: namespaceFor(join.roomId),
        context: {
          roomId: join.roomId,
          identity: join.identity,
          accessEpoch,
        },
      }
    },

    // Frames keep their order: all queue behind the same Room load promise.
    async open(peer) {
      const context = roomContextOf(peer)
      if (!context) return refuse(peer, peer.context.signedOut === true)

      const { roomId } = context
      const seat = async () => {
        let { identity, accessEpoch } = context
        while (accessEpoch !== rooms.accessEpoch) {
          accessEpoch = rooms.accessEpoch
          const join = await resolve(peer.request)
          if (join.status !== "ok") return join.status
          if (join.roomId !== roomId) return "refused"
          identity = join.identity
        }
        // Nothing awaits between that check and the seat, so any later change
        // finds a seat to evict. Wrapped, as the load isn't waited for here.
        const joining = joinRoom(
          rooms,
          roomId,
          peer,
          identity,
          env.LIVE_DRAWING_SEATS,
          new URL(peer.request.url).searchParams.get("have"),
        )
        return { joining }
      }
      const seating = seat().catch(() => "failed" as const)
      seatings.set(peer, seating)
      const seated = await seating
      if (seated === "refused" || seated === "signin")
        return refuse(peer, seated === "signin")
      // The client retries on this one.
      if (seated === "failed") return peer.close(1011, "Access unavailable")
      // The cap is checked here, not at the upgrade: a refused handshake
      // reaches the browser as an opaque 1006.
      const { status } = await seated.joining
      if (status === "full") peer.close(ROOM_FULL_CLOSE_CODE, "Room full")
      if (status === "closing")
        peer.close(SERVER_RESTART_CLOSE_CODE, SERVER_RESTART_CLOSE_REASON)
      const room = rooms.rooms.get(context.roomId)
      if (status === "ok" && room) {
        seatedIn.set(peer, room)
        announceLive(room)
      }
    },

    async message(peer, message) {
      const context = roomContextOf(peer)
      if (!context) return

      // Raw frame, so it isn't decoded too. The build sets ws `maxPayload` to
      // the same cap (vite.config.ts), so ws refuses first; this is the fallback.
      if (exceedsFrameCap(message.rawData))
        return peer.close(FRAME_TOO_LARGE_CLOSE_CODE, "Frame too large")

      // Over budget, frames are dropped unread. The client's next full sync
      // heals a dropped edit; closing would only hand it a fresh budget.
      const text = message.text()
      const now = Date.now()
      const budget = budgets.get(peer) ?? createInboundBudget(now)
      budgets.set(peer, budget)
      if (!budget.spend(Buffer.byteLength(text), now)) return

      await seatings.get(peer)
      const room = seatedIn.get(peer)
      const nameNow = () => room?.seats.get(peer.id)?.participant.name
      const nameBefore = nameNow()
      const outcome = await receiveFromPeer(rooms, context.roomId, peer, text)
      // A guest named themselves, which their badge shows.
      if (room && nameNow() !== nameBefore) announceLive(room)
      // Seat swept while the socket stayed open: close so the client rejoins.
      if (outcome === "evicted") peer.close(1000, "Rejoin")
    },

    // The last one out waits for the Room's final write.
    async close(peer) {
      const context = roomContextOf(peer)
      if (!context) return
      await seatings.get(peer)
      const room = seatedIn.get(peer)
      if (room) announceLive(room)
      await leaveRoom(rooms, context.roomId, peer)
    },
  })
