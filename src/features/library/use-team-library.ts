import { useHandleLibrary } from "@excalidraw/excalidraw"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useMemo, useRef } from "react"
import { toast } from "sonner"
import { m } from "@/paraglide/messages"
import {
  LibraryChangeRefused,
  libraryQueryOptions,
  readLibraryResponse,
} from "./queries"
import { changeLibrary } from "./server"
import { createLibrarySync } from "./sync"

/**
 * Shows the team library in the editor's Library panel and saves its edits.
 * Returns the `onLibraryChange` handler. Off for members outside Team: their
 * panel is the editor's own, as for guests.
 */
export function useTeamLibrary(
  excalidrawAPI: ExcalidrawImperativeAPI | null,
  enabled: boolean,
) {
  const queryClient = useQueryClient()
  const { data, isPending } = useQuery({ ...libraryQueryOptions(), enabled })

  const sync = useMemo(
    () =>
      enabled &&
      excalidrawAPI &&
      createLibrarySync({
        save: async (change) =>
          readLibraryResponse(await changeLibrary({ data: change })),
        load: () =>
          queryClient.fetchQuery({ ...libraryQueryOptions(), staleTime: 0 }),
        show: (libraryItems) => {
          void excalidrawAPI.updateLibrary({ libraryItems })
        },
        onSaveError: (error) =>
          toast.error(m.library_save_failed(), {
            id: "library-save-error",
            description:
              error instanceof LibraryChangeRefused ? error.message : undefined,
          }),
      }),
    [enabled, excalidrawAPI, queryClient],
  )
  useEffect(() => {
    if (sync && data) sync.receive(data)
  }, [sync, data])

  // Leaving Team takes the items off an open editor too.
  const wasEnabled = useRef(enabled)
  useEffect(() => {
    if (wasEnabled.current && !enabled) {
      queryClient.removeQueries({ queryKey: libraryQueryOptions().queryKey })
      void excalidrawAPI?.updateLibrary({ libraryItems: [] })
    }
    wasEnabled.current = enabled
  }, [enabled, excalidrawAPI, queryClient])

  // Installs from "Browse libraries": the site sends a tab back with an
  // `#addLibrary` link, Excalidraw adds the items, and the change saves them.
  // Held until the team library is shown, which would replace the install;
  // declared after the effect above so it runs second in the same commit.
  useHandleLibrary({
    excalidrawAPI: enabled && !isPending ? excalidrawAPI : null,
  })

  return sync ? sync.change : undefined
}
