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
import { LIVE_CHANGED } from "@/features/list-updates/protocol"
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

/** Per socket: the access check after it is seated. Its frames wait for it. */
const rechecks = new WeakMap<object, Promise<RoomJoin>>()

function roomContextOf(peer: { context: Record<string, unknown> }) {
  const { roomId, identity } = peer.context as Partial<{
    roomId: string
    identity: ParticipantIdentity
  }>
  return roomId && identity ? { roomId, identity } : null
}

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
 * `resolve` admits or refuses a socket. It runs on the upgrade and again once
 * the socket is seated, and refuses every failure alike. `limitFailures` puts
 * the entry under the token-guessing budget; by-id joins need a session, so
 * guessing ids gains nothing and their refusals must not block share links.
 */
export const defineRoomSocket = (
  resolve: (request: Request) => Promise<RoomJoin>,
  { limitFailures }: { limitFailures: boolean },
) =>
  defineWebSocketHandler({
    async upgrade(request) {
      // Refused like a dead link (see below), and not a token guess.
      if (!fromOwnOrigin(request)) return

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
        return
      }

      return {
        namespace: namespaceFor(join.roomId),
        context: {
          roomId: join.roomId,
          identity: join.identity,
        },
      }
    },

    // Frames keep their order: all queue behind the same Room load promise.
    async open(peer) {
      // The one close the client's reconnect loop treats as final.
      const context = roomContextOf(peer)
      if (!context)
        return peer.close(LINK_DEAD_CLOSE_CODE, LINK_DEAD_CLOSE_REASON)

      // Seat first, then check access again. Access lost during the
      // handshake (a dead link, a trash) either fails this check or finds the
      // seat to evict.
      const joining = joinRoom(
        rooms,
        context.roomId,
        peer,
        context.identity,
        env.LIVE_DRAWING_SEATS,
      )
      const rechecking = resolve(peer.request)
      rechecks.set(peer, rechecking)
      const recheck = await rechecking
      if (recheck.status !== "ok" || recheck.roomId !== context.roomId) {
        await leaveRoom(rooms, context.roomId, peer)
        return peer.close(LINK_DEAD_CLOSE_CODE, LINK_DEAD_CLOSE_REASON)
      }
      // The link's permission or the member's spaces changed during the
      // handshake: rejoin under them, as no eviction saw this seat.
      const { canEdit, spaces } = recheck.identity
      if (
        canEdit !== context.identity.canEdit ||
        spaces.size !== context.identity.spaces.size ||
        [...spaces].some(
          ([space, permission]) =>
            context.identity.spaces.get(space) !== permission,
        )
      ) {
        await leaveRoom(rooms, context.roomId, peer)
        return peer.close(1000, "Rejoin")
      }
      // The cap is checked here, not at the upgrade: a refused handshake
      // reaches the browser as an opaque 1006.
      const { status } = await joining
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

      // A seat with stale edit rights is gone by then, and its frames with it.
      await rechecks.get(peer)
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
      const room = seatedIn.get(peer)
      if (room) announceLive(room)
      await leaveRoom(rooms, context.roomId, peer)
    },
  })
