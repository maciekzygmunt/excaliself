import { useBlocker } from "@tanstack/react-router"
import { useCallback, useEffect } from "react"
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
import { m } from "@/paraglide/messages"

/** How long leaving waits for a save before it asks. */
const SAVE_WAIT_MS = 2000

/**
 * Asks before the drawing is left with edits a save can't store. A reload or
 * a closed tab gets the browser's own prompt.
 */
export function UnsavedChangesDialog({
  isUnsaved,
  save,
  refuseLogin = false,
}: {
  isUnsaved: () => boolean
  /** Rejects when the edits couldn't be saved. */
  save: () => Promise<void>
  /**
   * Stays, without asking, when a request of an ended session redirects to
   * /login. The Room's own notice says so and offers to sign in.
   */
  refuseLogin?: boolean
}) {
  const shouldBlockFn = useCallback(
    async ({
      current,
      next,
    }: {
      current: { pathname: string }
      next: { pathname: string }
    }) => {
      if (current.pathname === next.pathname || !isUnsaved()) return false
      return Promise.race([
        save().then(
          // It can resolve with some edits, such as an image, not stored.
          isUnsaved,
          () => true,
        ),
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(true), SAVE_WAIT_MS),
        ),
      ])
    },
    [isUnsaved, save],
  )
  const blocker = useBlocker({
    shouldBlockFn,
    enableBeforeUnload: isUnsaved,
    withResolver: true,
  })

  const refused =
    refuseLogin &&
    blocker.status === "blocked" &&
    blocker.next.pathname === "/login"
  useEffect(() => {
    if (refused) blocker.reset?.()
  }, [refused, blocker])

  return (
    <AlertDialog
      open={blocker.status === "blocked" && !refused}
      onOpenChange={(open) => {
        if (!open) blocker.reset?.()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{m.drawing_leave_title()}</AlertDialogTitle>
          <AlertDialogDescription>
            {m.drawing_leave_description()}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{m.drawing_leave_stay()}</AlertDialogCancel>
          <Button variant="destructive" onClick={blocker.proceed}>
            {m.drawing_leave_confirm()}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
