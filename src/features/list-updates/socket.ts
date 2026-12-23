// The lists socket, behind `server/routes/ws/lists.ts`. Members only.

import { defineWebSocketHandler } from "nitro"
import { auth } from "@/lib/auth"
import { fromOwnOrigin } from "@/lib/same-origin"
import {
  SERVER_RESTART_CLOSE_CODE,
  SERVER_RESTART_CLOSE_REASON,
} from "@/lib/socket/shutdown"
import { listUpdates } from "./hub"
import { PING, PONG, SIGNED_OUT_CLOSE_CODE } from "./protocol"

type ListsContext = {
  userId?: string
  sessionId?: string
  tabId?: string | null
  unsubscribe?: () => void
}

export const listsSocket = defineWebSocketHandler({
  async upgrade(request) {
    if (!fromOwnOrigin(request)) return
    const session = await auth.api.getSession({ headers: request.headers })
    // Accept and close in `open`: a refused handshake is an opaque 1006 the
    // client can't tell from an outage, so it would retry forever.
    if (!session) return
    const tabId = new URL(request.url).searchParams.get("tab")
    return {
      context: {
        userId: session.user.id,
        sessionId: session.session.id,
        tabId,
      },
    }
  },

  open(peer) {
    const context = peer.context as ListsContext
    const { userId, sessionId, tabId = null } = context
    if (!userId || !sessionId)
      return peer.close(SIGNED_OUT_CLOSE_CODE, "Signed out")
    context.unsubscribe = listUpdates.add({
      userId,
      sessionId,
      tabId,
      // A tab from before the update that added tab ids knows only the kinds.
      notify: (update) => peer.send(tabId ? update : update.split(":")[0]),
      close: () =>
        peer.close(SERVER_RESTART_CLOSE_CODE, SERVER_RESTART_CLOSE_REASON),
    })
  },

  message(peer, message) {
    if (message.text() === PING) peer.send(PONG)
  },

  close(peer) {
    ;(peer.context as ListsContext).unsubscribe?.()
  },
})
