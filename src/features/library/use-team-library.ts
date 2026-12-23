import { useHandleLibrary } from "@excalidraw/excalidraw"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useMemo, useRef } from "react"
import { toast } from "sonner"
import { m } from "@/paraglide/messages"
import {
  LibraryChangeRefused,
  libraryQueryOptions,
  readLibraryResponse,
} from "./queries"
import { changeLibrary } from "./server"
import { createLibrarySync, type LibraryChange } from "./sync"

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

  // A mutation, so the lists socket's echo of a save waits for its answer.
  const { mutateAsync: save } = useMutation({
    mutationKey: libraryQueryOptions().queryKey,
    mutationFn: async (change: LibraryChange) =>
      readLibraryResponse(await changeLibrary({ data: change })),
    // Offline, fail at once instead of holding the change.
    networkMode: "always",
    onSuccess: (library) =>
      queryClient.setQueryData(libraryQueryOptions().queryKey, library),
  })

  const sync = useMemo(
    () =>
      enabled &&
      excalidrawAPI &&
      createLibrarySync({
        save,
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
    [enabled, excalidrawAPI, save],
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

  // Outside Team, "Browse libraries" installs locally right away. For Team
  // members, handle #addLibrary after the effect above shows the library
  // so its initial load can't overwrite the install.
  useHandleLibrary({
    excalidrawAPI: enabled && isPending ? null : excalidrawAPI,
  })

  return sync ? sync.change : undefined
}
