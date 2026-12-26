import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { File, Pencil, Trash2 } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { RenameDialog } from "@/components/rename-dialog"
import { useCanEditSpace } from "@/components/space-label"
import { useTrashFolder } from "@/features/folders/mutations"
import { foldersQueryOptions } from "@/features/folders/queries"
import { m } from "@/paraglide/messages"
import {
  type PaletteContextSection,
  usePaletteContextSection,
} from "./CommandPalette"
import { useCreateDialog } from "./CreateDialog"

type FolderPaletteContextProps = {
  folderId: string
}

/**
 * Contributes the folder page's "This folder" palette section (spec §5.3):
 * New drawing in this folder (closes into the create dialog scoped here),
 * Rename folder (closes into the standard rename dialog), Move folder to
 * trash (tier-1: the whole subtree as one unit, instant, undo toast, lands
 * on Home). Reads from the live folders list, so a folder trashed from
 * another surface contributes nothing.
 */
export function FolderPaletteContext({ folderId }: FolderPaletteContextProps) {
  const navigate = useNavigate()
  const [renameOpen, setRenameOpen] = useState(false)

  // The list cache, not a detail query: renames patch the list
  // optimistically, so the dialog prefill tracks them in the same frame
  const { data: folder } = useQuery({
    ...foldersQueryOptions(),
    select: (folders) => folders.find((f) => f.id === folderId),
  })

  const canEditSpace = useCanEditSpace()
  const { openCreateDrawingDialog } = useCreateDialog()
  const trashFolder = useTrashFolder()
  // Latest-ref so the section memo doesn't rebuild every render just because
  // useTrashFolder returns a fresh closure each time
  const trashFolderRef = useRef(trashFolder)
  useEffect(() => {
    trashFolderRef.current = trashFolder
  })

  const section = useMemo<PaletteContextSection | null>(() => {
    // Every row changes the folder, so a view-only one contributes nothing.
    if (!folder || !canEditSpace(folder.space)) return null
    return {
      title: m.palette_folder_section(),
      rows: [
        {
          id: "folder:new-drawing",
          label: m.palette_folder_new_drawing(),
          icon: File,
          onSelect: () =>
            openCreateDrawingDialog({ id: folder.id, name: folder.name }),
        },
        {
          id: "folder:rename",
          label: m.palette_folder_rename(),
          icon: Pencil,
          onSelect: () => setRenameOpen(true),
        },
        {
          id: "folder:trash",
          label: m.palette_folder_trash(),
          icon: Trash2,
          destructive: true,
          leavesPage: true,
          onSelect: async () => {
            // Instant, no confirm — the mutation shows the undo toast itself.
            // Land on Home *before* trashing: the optimistic prune drops this
            // folder from the list cache, and FolderPage escapes a vanished
            // folder to /drawings — if the prune won that race, it would
            // override the Home landing the spec asks for.
            try {
              await navigate({ to: "/draw" })
            } catch {
              // A failed navigation must not cancel the trash — FolderPage's
              // vanished-folder escape still moves the user off the dead page.
            }
            trashFolderRef.current(folder)
          },
        },
      ],
    }
  }, [folder, canEditSpace, openCreateDrawingDialog, navigate])

  usePaletteContextSection(section)

  if (!folder) return null
  return (
    <RenameDialog
      open={renameOpen}
      onOpenChange={setRenameOpen}
      target={{ kind: "folder", id: folder.id, name: folder.name }}
    />
  )
}
