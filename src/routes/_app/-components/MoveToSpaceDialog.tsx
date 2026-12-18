// The one confirm every move across spaces passes through: Private → shared
// (spec: Move to Team) or shared → another shared space. With more than one
// target and none picked yet, it also asks which space.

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
import {
  moveTargets,
  sharedSpaceName,
  useSharedSpaces,
  useSpaceInfo,
} from "@/components/space-label"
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
import { type MoveSource, useMoveToSpace } from "@/features/spaces/mutations"
import { isSharedSpace } from "@/features/spaces/space-ids"
import { describeContents } from "@/features/trash/destroy-copy"
import { m } from "@/paraglide/messages"
import { useActiveSpace } from "./ActiveSpace"

export type PendingMove = {
  item: MoveSource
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
  const spaceInfo = useSpaceInfo()
  const targets = pendingMove
    ? moveTargets(sharedSpaces, pendingMove.item.space)
    : []
  const { drawings, folders } = pendingMove?.counts ?? {
    drawings: 0,
    folders: 0,
  }
  // Zero parts drop out; a drawing or an empty folder gets no sentence.
  const contents = describeContents(drawings, folders)
  const target = targets.find((space) => space.id === pendingMove?.space)
  const { title, description } = confirmCopy({
    name: pendingMove?.name ?? "",
    // Shared → shared names the source, to say who loses access.
    source:
      pendingMove && isSharedSpace(pendingMove.item.space)
        ? spaceInfo(pendingMove.item.space).label
        : null,
    space: target ? sharedSpaceName(target) : null,
    contents,
  })

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {pendingMove?.folderId === null && targets.length > 1 && (
          <SpaceChoice
            spaces={targets}
            value={pendingMove.space}
            onChange={onPickSpace}
          />
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{m.dialog_cancel()}</AlertDialogCancel>
          <Button variant="primary" onClick={onConfirm} disabled={!target}>
            {target
              ? m.move_confirm({ space: sharedSpaceName(target) })
              : m.move_confirm_unpicked()}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

// The confirm's words. `space` is null until the member picks one.
function confirmCopy({
  name,
  source,
  space,
  contents,
}: {
  name: string
  source: string | null
  space: string | null
  contents: string | null
}) {
  if (source === null) {
    if (space === null)
      return {
        title: m.move_pick_title({ name }),
        description: m.move_pick_description(),
      }
    return {
      title: m.move_title({ name, space }),
      description: contents
        ? m.move_description_contents({ contents, space })
        : m.move_description({ space }),
    }
  }
  if (space === null)
    return {
      title: m.move_between_pick_title({ name, source }),
      description: m.move_between_pick_description({ source }),
    }
  return {
    title: m.move_between_title({ name, source, space }),
    description: contents
      ? m.move_between_description_contents({ contents, source, space })
      : m.move_between_description({ source, space }),
  }
}

type MoveToSpaceContextValue = {
  /**
   * Opens the confirm for a move out of `item.space`. `space` and `folderId`
   * come from a drop; a menu passes neither and the dialog asks when there is
   * a choice. Null without shared spaces; entry points also hide when
   * `useMoveLabel` finds nowhere to move.
   */
  requestMoveToSpace:
    | ((
        item: MoveSource,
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
  const move = useMoveToSpace()
  const { setActiveSpace } = useActiveSpace()
  const [open, setOpen] = useState(false)
  // Kept across close so the copy doesn't blank during the exit animation.
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null)
  const flushRef = useRef<(() => Promise<void>) | null>(null)

  const requestMoveToSpace = useCallback(
    (
      item: MoveSource,
      name: string,
      folderId: string | null = null,
      space?: string,
    ) => {
      // One place to go: no need to ask.
      const targets = moveTargets(sharedSpaces, item.space)
      const target = space ?? (targets.length === 1 ? targets[0].id : null)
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
      setPendingMove({ item, name, space: target, folderId, counts })
      setOpen(true)
    },
    [queryClient, sharedSpaces],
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
