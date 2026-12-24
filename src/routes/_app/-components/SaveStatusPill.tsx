import { Cloud, CloudAlert, CloudOff, Loader2 } from "lucide-react"
import { type SaveStatusStore, useSaveStatus } from "@/hooks/use-auto-save"
import { useOnline } from "@/hooks/use-online"
import { m } from "@/paraglide/messages"

type Props = {
  saving: boolean
  saved: boolean
  /** The last save failed, and the edits wait on this device. */
  onDevice?: boolean
  /** The edits are nowhere but in this tab. Stays through each retry. */
  notSaved?: boolean
}

/** The pill of an autosaved canvas. Only it re-renders as a save starts and ends. */
export function AutoSaveStatusPill({
  status,
  onDevice,
}: {
  status: SaveStatusStore
  onDevice: boolean
}) {
  const online = useOnline()
  const { saving, saved, failed } = useSaveStatus(status)
  return (
    <SaveStatusPill
      saving={saving && !onDevice}
      saved={saved}
      onDevice={onDevice}
      // Offline, a save waits for the network instead of failing.
      notSaved={!onDevice && (failed || (saving && !online))}
    />
  )
}

export function SaveStatusPill({ saving, saved, onDevice, notSaved }: Props) {
  if (!saving && !saved && !onDevice && !notSaved) return null
  return (
    <div className="order-first mr-2 flex items-center gap-1.5 self-stretch rounded-(--border-radius-lg) bg-(--color-surface-low) px-2.5 text-xs font-(--ui-font) text-(--color-on-surface) ring-1 ring-(--color-surface-lowest) animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      {notSaved ? (
        <>
          <CloudAlert className="h-3.5 w-3.5 text-destructive" />
          <span>{m.drawing_not_saved()}</span>
        </>
      ) : saving ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>{m.drawing_saving()}</span>
        </>
      ) : onDevice ? (
        <>
          <CloudOff className="h-3.5 w-3.5" />
          <span>{m.offline_status_waiting()}</span>
        </>
      ) : (
        <>
          <Cloud className="h-3.5 w-3.5" />
          <span>{m.drawing_saved()}</span>
        </>
      )}
    </div>
  )
}
