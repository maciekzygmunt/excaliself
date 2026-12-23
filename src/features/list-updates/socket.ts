// The lists socket, behind `server/routes/ws/lists.ts`. Members only.

import { defineWebSocketHandler } from "nitro"
import { auth } from "@/lib/auth"
import { fromOwnOrigin } from "@/lib/same-origin"
import {
  SERVER_RESTART_CLOSE_CODE,
  SERVER_RESTART_CLOSE_REASON,
} from "@/lib/socket/shutdown"
import { listUpdates } from "./hub"
import {
  LISTS_CHANGED,
  type ListUpdate,
  PING,
  PONG,
  SIGNED_OUT_CLOSE_CODE,
  SPACES_CHANGED,
  TRASH_CHANGED,
} from "./protocol"

type ListsContext = {
  userId?: string
  sessionId?: string
  tabId?: string | null
  hangUps?: number
  unsubscribe?: () => void
}

/** For a tab from before the update that added tab ids: it knows only these kinds. */
const oldFrame = (update: ListUpdate) =>
  update === TRASH_CHANGED || update === SPACES_CHANGED
    ? LISTS_CHANGED
    : update.split(":")[0]

export const listsSocket = defineWebSocketHandler({
  async upgrade(request) {
    if (!fromOwnOrigin(request)) return
    const hangUps = listUpdates.hangUps()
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
        hangUps,
      },
    }
  },

  open(peer) {
    const context = peer.context as ListsContext
    const { userId, sessionId, tabId = null } = context
    if (!userId || !sessionId)
      return peer.close(SIGNED_OUT_CLOSE_CODE, "Signed out")
    // Maybe this session's, ended after the check above: check again.
    if (context.hangUps !== listUpdates.hangUps())
      return peer.close(SERVER_RESTART_CLOSE_CODE, SERVER_RESTART_CLOSE_REASON)
    context.unsubscribe = listUpdates.add({
      userId,
      sessionId,
      tabId,
      notify: (update) => peer.send(tabId ? update : oldFrame(update)),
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
