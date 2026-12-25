import { useEffect, useRef } from "react"
import { toast } from "sonner"
import { m } from "@/paraglide/messages"
import type { useRoom } from "./use-room"

const NOTICES = {
  "signed-out": {
    title: m.drawing_signed_out_title,
    description: m.drawing_signed_out_description,
  },
  full: {
    title: m.drawing_room_full_title,
    description: m.drawing_room_full_description,
  },
  "view-only": {
    title: m.drawing_edits_refused_title,
    description: m.drawing_edits_refused_description,
  },
}

/**
 * Says why a live drawing stopped saving this tab's edits, for as long as it
 * does. `signIn` leaves for the sign-in page; with nothing unsaved, it runs at
 * once.
 */
export function useRoomNotices(
  room: Pick<
    ReturnType<typeof useRoom>,
    "connectionStatus" | "canEdit" | "lostSession" | "unsaved" | "isUnsaved"
  >,
  signIn: () => void,
) {
  const { connectionStatus, canEdit, lostSession, unsaved, isUnsaved } = room
  const notice =
    connectionStatus === "signed-out" || connectionStatus === "full"
      ? connectionStatus
      : // Drawn before the switch to view only, so the Room never answers.
        canEdit === false && unsaved
        ? lostSession
          ? "signed-out"
          : "view-only"
        : null
  const signInRef = useRef(signIn)
  signInRef.current = signIn

  useEffect(() => {
    if (!notice) return
    const signedOut = notice === "signed-out"
    if (signedOut && !isUnsaved()) return signInRef.current()
    const { title, description } = NOTICES[notice]
    const id = toast.error(title(), {
      duration: Number.POSITIVE_INFINITY,
      description: description(),
      // A swipe would take the only way to sign in with it.
      dismissible: !signedOut,
      action: signedOut && {
        label: m.auth_sign_in(),
        onClick: () => signInRef.current(),
      },
    })
    return () => {
      toast.dismiss(id)
    }
  }, [notice, isUnsaved])
}
