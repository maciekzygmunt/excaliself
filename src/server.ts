import handler from "@tanstack/react-start/server-entry"
import { compressResponse } from "@/lib/compress-response"
import "@/lib/language"
import { paraglideMiddleware } from "@/paraglide/server"

// Runs every page and server fn request inside Paraglide's per-request
// locale, so getLocale() and m.*() answer in the request's language.
export default {
  fetch: async (request: Request) =>
    compressResponse(
      request,
      await paraglideMiddleware(request, () => handler.fetch(request)),
    ),
}
