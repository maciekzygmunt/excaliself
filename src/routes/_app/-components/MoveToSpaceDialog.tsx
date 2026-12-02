// The one confirm every private → shared space move passes through (spec:
// Move to Team), ported from the sidebar prototype. With more than one shared
// space and no target yet, it also asks which space.

import { useQueryClient } from "@tanstack/react-query"
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react"
import { SpaceChoice } from "@/components/space-choice"
import { sharedSpaceName, useSharedSpaces } from "@/components/space-label"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { collectFolderSubtreeIds } from "@/features/folders/subtree"
import type { MoveItem } from "@/features/spaces/move-to-space"
import { useMoveToSpace } from "@/features/spaces/mutations"
import { describeContents } from "@/features/trash/destroy-copy"
import { m } from "@/paraglide/messages"
import { useActiveSpace } from "./ActiveSpace"

export type PendingMove = {
  item: MoveItem
  name: string
  /** The target space; null until the member picks one. */
  space: string | null
  /** Folder of that space to land in; null is its root. */
  folderId: string | null
  counts: { drawings: number; folders: number }
}

export function MoveToSpaceDialog({
  open,
  pendingMove,
  onPickSpace,
  onConfirm,
  onCancel,
}: {
  open: boolean
  pendingMove: PendingMove | null
  onPickSpace: (space: string) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  const sharedSpaces = useSharedSpaces()
  const { drawings, folders } = pendingMove?.counts ?? {
    drawings: 0,
    folders: 0,
  }
  // Zero parts drop out; a drawing or an empty folder gets no sentence.
  const contents = describeContents(drawings, folders)
  const target = sharedSpaces.find((space) => space.id === pendingMove?.space)
  const space = target ? sharedSpaceName(target) : ""

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {target
              ? m.move_title({ name: pendingMove?.name ?? "", space })
              : m.move_pick_title({ name: pendingMove?.name ?? "" })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {!target
              ? m.move_pick_description()
              : contents
                ? m.move_description_contents({ contents, space })
                : m.move_description({ space })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {pendingMove?.folderId === null && sharedSpaces.length > 1 && (
          <SpaceChoice
            spaces={sharedSpaces}
            value={pendingMove.space}
            onChange={onPickSpace}
          />
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{m.dialog_cancel()}</AlertDialogCancel>
          <Button variant="primary" onClick={onConfirm} disabled={!target}>
            {target ? m.move_confirm({ space }) : m.move_confirm_unpicked()}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

type MoveToSpaceContextValue = {
  /**
   * Opens the confirm. `space` and `folderId` come from a drop; a menu passes
   * neither and the dialog asks when there is a choice. Null without shared
   * spaces, so no entry point shows.
   */
  requestMoveToSpace:
    | ((
        item: MoveItem,
        name: string,
        folderId?: string | null,
        space?: string,
      ) => void)
    | null
  /**
   * The open canvas registers its autosave flush, so a move from any entry
   * point saves the last solo edits first. Returns the unregister.
   */
  registerFlush: (flush: () => Promise<void>) => () => void
  /** Runs the open canvas's autosave flush; resolves at once without one. */
  flushCanvas: () => Promise<void>
}

const MoveToSpaceContext = createContext<MoveToSpaceContextValue | null>(null)

export function MoveToSpaceProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const sharedSpaces = useSharedSpaces()
  const only = sharedSpaces.length === 1 ? sharedSpaces[0] : undefined
  const move = useMoveToSpace()
  const { setActiveSpace } = useActiveSpace()
  const [open, setOpen] = useState(false)
  // Kept across close so the copy doesn't blank during the exit animation.
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null)
  const flushRef = useRef<(() => Promise<void>) | null>(null)

  const requestMoveToSpace = useCallback(
    (
      item: MoveItem,
      name: string,
      folderId: string | null = null,
      space: string | undefined = only?.id,
    ) => {
      const drawings =
        queryClient.getQueryData(drawingsQueryOptions().queryKey) ?? []
      const folders =
        queryClient.getQueryData(foldersQueryOptions().queryKey) ?? []
      let counts = { drawings: 0, folders: 0 }
      if (item.type === "folder") {
        const subtree = collectFolderSubtreeIds(folders, item.id)
        counts = {
          drawings: drawings.filter(
            (d) => d.folderId !== null && subtree.has(d.folderId),
          ).length,
          folders: subtree.size - 1,
        }
      }
      setPendingMove({ item, name, space: space ?? null, folderId, counts })
      setOpen(true)
    },
    [queryClient, only?.id],
  )

  const confirmMove = () => {
    const space = pendingMove?.space
    if (!pendingMove || !space) return
    move.mutate({
      item: pendingMove.item,
      space,
      folderId: pendingMove.folderId,
      beforeMove: flushRef.current ?? undefined,
    })
    setOpen(false)
    // The sidebar shows the space, so the item is seen landing.
    setActiveSpace(space)
  }

  const registerFlush = useCallback((flush: () => Promise<void>) => {
    flushRef.current = flush
    return () => {
      if (flushRef.current === flush) flushRef.current = null
    }
  }, [])

  const flushCanvas = useCallback(async () => {
    await flushRef.current?.()
  }, [])

  const value = useMemo(
    () => ({
      requestMoveToSpace: sharedSpaces.length > 0 ? requestMoveToSpace : null,
      registerFlush,
      flushCanvas,
    }),
    [sharedSpaces, requestMoveToSpace, registerFlush, flushCanvas],
  )

  return (
    <MoveToSpaceContext.Provider value={value}>
      {children}
      <MoveToSpaceDialog
        open={open}
        pendingMove={pendingMove}
        onPickSpace={(space) =>
          setPendingMove((pending) => pending && { ...pending, space })
        }
        onConfirm={confirmMove}
        onCancel={() => setOpen(false)}
      />
    </MoveToSpaceContext.Provider>
  )
}

export function useMoveToSpaceDialog() {
  const ctx = useContext(MoveToSpaceContext)
  if (!ctx)
    throw new Error(
      "useMoveToSpaceDialog must be used within MoveToSpaceProvider",
    )
  return ctx
}
