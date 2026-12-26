import { ParaglideMessage } from "@inlang/paraglide-js-react"
import { useNavigate } from "@tanstack/react-router"
import { Folder, Plus } from "lucide-react"
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { toast } from "sonner"
import { HintKey } from "@/components/key-hint"
import { useCanEditSpace, useSpaceInfo } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import type { Space } from "@/db/schema"
import { useCreateDrawing } from "@/features/drawings/mutations"
import { useCreateFolder } from "@/features/folders/mutations"
import { useBrowsedSpace } from "@/features/spaces/browse"
import { isSharedSpace, PRIVATE_SPACE } from "@/features/spaces/space-ids"
import { m } from "@/paraglide/messages"
import { useActiveSpace } from "./ActiveSpace"

export type FolderScope = { id: string; name: string }

// `space` picks where a root-level item lands; without it, the space being
// browsed. Inside a folder the server uses the folder's space instead.
export type CreateTarget =
  | { kind: "drawing"; folder?: FolderScope | null; space?: Space }
  | { kind: "folder"; folder?: FolderScope | null; space?: Space }

type CreateDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: CreateTarget
}

export function CreateDialog({
  open,
  onOpenChange,
  target,
}: CreateDialogProps) {
  const navigate = useNavigate()
  const createDrawingMutation = useCreateDrawing()
  const createFolderMutation = useCreateFolder()
  const browsedSpace = useBrowsedSpace()
  const shownSpace = target.space ?? browsedSpace
  const space = shownSpace ?? PRIVATE_SPACE
  const shownInfo = useSpaceInfo()(space)
  const [name, setName] = useState("")
  // The request this open of the dialog waits for. A ref, so a double Enter
  // can't race ahead of isPending's re-render.
  const requestRef = useRef<symbol | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [isPending, setIsPending] = useState(false)
  // The new drawing opens, so focus stays off the button behind the dialog.
  const [leaving, setLeaving] = useState(false)

  // The provider keeps this component mounted across opens — reset on every
  // open so a previously created name can't leak into the next session, and
  // let go of the request on close, so its late reply can't touch the next one
  useEffect(() => {
    if (open) {
      setName("")
      setLeaving(false)
    }
    return () => {
      requestRef.current = null
      setIsPending(false)
    }
  }, [open])

  const submit = async () => {
    const trimmed = name.trim()
    // The input keeps the focus while the closed dialog fades out
    if (!open || !trimmed || requestRef.current) return
    const request = Symbol()
    requestRef.current = request
    setIsPending(true)
    try {
      if (target.kind === "drawing") {
        const id = await createDrawingMutation.mutateAsync({
          data: { name: trimmed, folderId: target.folder?.id ?? null, space },
        })
        const openDrawing = () => navigate({ to: "/draw/$id", params: { id } })
        if (requestRef.current === request) {
          setLeaving(true)
          onOpenChange(false)
          openDrawing()
        } else {
          // The user closed the dialog and moved on: offer, don't pull
          toast(m.drawings_duplicated({ name: trimmed }), {
            action: { label: m.drawings_open(), onClick: openDrawing },
          })
        }
      } else {
        await createFolderMutation.mutateAsync({
          data: { name: trimmed, parentId: target.folder?.id ?? null, space },
        })
        if (requestRef.current === request) onOpenChange(false)
      }
    } catch {
      // Keep the dialog open so the typed name isn't lost
      toast.error(
        target.kind === "drawing"
          ? m.create_drawing_failed()
          : m.create_folder_failed(),
      )
    } finally {
      if (requestRef.current === request) {
        requestRef.current = null
        setIsPending(false)
      }
    }
  }

  const { folder } = target

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        // The whole dialog exists to type a name into
        focusRef={inputRef}
        finalFocus={!leaving}
        className="top-[30%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-sm"
      >
        <DialogTitle className="sr-only">
          {target.kind === "drawing"
            ? m.create_drawing_title()
            : m.create_folder_title()}
        </DialogTitle>
        <div className="m-2 flex items-center gap-2.5 rounded-md bg-well px-3 py-2.5 shadow-well">
          <Plus className="h-4 w-4 shrink-0 text-iris" strokeWidth={2.5} />
          <input
            ref={inputRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                submit()
              }
            }}
            // Not disabled, which would drop the focus if creating fails
            readOnly={isPending}
            placeholder={
              target.kind === "drawing"
                ? m.create_drawing_placeholder()
                : m.create_folder_placeholder()
            }
            className="flex-1 bg-transparent text-sm text-foreground outline-none pointer-coarse:-my-2 pointer-coarse:h-10 placeholder:text-faint-foreground read-only:text-muted-foreground"
          />
        </div>
        <div className="flex items-center justify-between border-t border-hairline bg-muted/40 px-4 py-2 pointer-coarse:py-1.5">
          {folder ? (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Folder className="h-3 w-3 shrink-0 fill-iris/70 text-iris" />
              {m.create_in_folder({ name: folder.name })}
            </span>
          ) : shownSpace ? (
            <span className="flex items-center gap-1.5 text-xs wrap-anywhere text-muted-foreground">
              <shownInfo.icon className="h-3 w-3 shrink-0 text-iris" />
              {isSharedSpace(shownSpace)
                ? m.create_in_team({ space: shownInfo.label })
                : m.create_in_private()}
            </span>
          ) : (
            <span className="text-xs text-faint-foreground">
              {target.kind === "drawing"
                ? m.create_new_drawing()
                : m.create_new_folder()}
            </span>
          )}
          <span className="flex items-center gap-1 text-xs text-faint-foreground pointer-coarse:hidden">
            <ParaglideMessage
              message={m.create_hint}
              markup={{ key: HintKey }}
            />
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="-mr-3 hidden text-iris pointer-coarse:inline-flex"
            disabled={!name.trim() || isPending}
            onClick={submit}
          >
            {m.create_submit()}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

type CreateDialogContextValue = {
  /**
   * Without a space, creates in the sidebar's active space, or in Private when
   * the member can only view that one.
   */
  openCreateDrawingDialog: (folder?: FolderScope, space?: Space) => void
  openCreateFolderDialog: (folder?: FolderScope, space?: Space) => void
}

const CreateDialogContext = createContext<CreateDialogContextValue | null>(null)

export function CreateDialogProvider({ children }: { children: ReactNode }) {
  const { activeSpace } = useActiveSpace()
  const canEditSpace = useCanEditSpace()
  // While Team is hidden there is one space, so the dialog names none.
  const inSpace = useCallback(
    (space?: Space) => {
      if (!activeSpace) return undefined
      const target = space ?? activeSpace
      return canEditSpace(target) ? target : PRIVATE_SPACE
    },
    [activeSpace, canEditSpace],
  )
  const [open, setOpen] = useState(false)
  // Kept across close so the content doesn't flip during the exit animation
  const [target, setTarget] = useState<CreateTarget>({ kind: "drawing" })

  const openCreateDrawingDialog = useCallback(
    (folder?: FolderScope, space?: Space) => {
      setTarget({
        kind: "drawing",
        folder: folder ?? null,
        space: inSpace(space),
      })
      setOpen(true)
    },
    [inSpace],
  )

  const openCreateFolderDialog = useCallback(
    (folder?: FolderScope, space?: Space) => {
      setTarget({
        kind: "folder",
        folder: folder ?? null,
        space: inSpace(space),
      })
      setOpen(true)
    },
    [inSpace],
  )

  const value = useMemo(
    () => ({ openCreateDrawingDialog, openCreateFolderDialog }),
    [openCreateDrawingDialog, openCreateFolderDialog],
  )

  return (
    <CreateDialogContext.Provider value={value}>
      {children}
      <CreateDialog open={open} onOpenChange={setOpen} target={target} />
    </CreateDialogContext.Provider>
  )
}

export function useCreateDialog() {
  const ctx = useContext(CreateDialogContext)
  if (!ctx)
    throw new Error("useCreateDialog must be used within CreateDialogProvider")
  return ctx
}
