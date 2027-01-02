import { type ServerOptions, WebSocketServer } from "ws"
import { MAX_FRAME_BYTES } from "./frame-cap"

/**
 * The ws server every websocket route runs on. The build hands it to Nitro's
 * crossws adapter (vite.config.ts). Left to itself, the adapter builds its
 * server from a copy of ws inside the crossws package, which the lockfile
 * cannot update. This one comes from the `ws` in package.json.
 */
export const createSocketServer = (options?: ServerOptions) =>
  new WebSocketServer({
    // What the adapter sets on a server it builds itself.
    noServer: true,
    handleProtocols: () => false,
    ...options,
    // ws refuses a larger frame from its header and closes with 1009.
    maxPayload: MAX_FRAME_BYTES,
  })
