import type { LibraryItems } from "@excalidraw/excalidraw/types"
import { queryOptions } from "@tanstack/react-query"
import { LIBRARY_VERSION_HEADER } from "./limits"
import { getLibrary } from "./server"

/** The team library, holding at least every change up to `version`. */
export type Library = { items: LibraryItems; version: number }

/** A change the server refused; the message says why, for the member. */
export class LibraryChangeRefused extends Error {}

/** Reads a library server fn's raw answer: the library, or a refusal. */
export async function readLibraryResponse(
  response: Response,
): Promise<Library> {
  if (!response.ok) throw new LibraryChangeRefused(await response.text())
  return {
    items: await response.json(),
    version: Number(response.headers.get(LIBRARY_VERSION_HEADER)),
  }
}

/** Never stale: the lists socket says when it changed. */
export const libraryQueryOptions = () =>
  queryOptions({
    queryKey: ["library"] as const,
    queryFn: async () => readLibraryResponse(await getLibrary()),
    staleTime: Number.POSITIVE_INFINITY,
    // A slow load must not replace the newer library a save answered with.
    // Also skips the default deep compare of up to 10 MB.
    structuralSharing: (current, next) => {
      const [held, loaded] = [current, next] as [Library | undefined, Library]
      return held && held.version > loaded.version ? held : loaded
    },
  })
