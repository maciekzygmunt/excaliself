import { getRequest } from "@tanstack/react-start/server"
import { auth } from "@/lib/auth"

type Session = ReturnType<typeof auth.api.getSession>

const sessions = new WeakMap<Request, Session>()

/**
 * The request's session, read from the database once per request. A page
 * render runs several server functions on one request. Never kept longer, so
 * a revoked session or a demotion holds from the next request.
 */
export function getRequestSession(): Session {
  const request = getRequest()
  let session = sessions.get(request)
  if (!session) {
    session = auth.api.getSession({ headers: request.headers })
    sessions.set(request, session)
  }
  return session
}
