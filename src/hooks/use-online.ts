import { onlineManager } from "@tanstack/react-query"
import { useSyncExternalStore } from "react"

/** Offline, react-query holds saves until the browser reconnects. */
export const useOnline = () =>
  useSyncExternalStore(
    onlineManager.subscribe.bind(onlineManager),
    () => onlineManager.isOnline(),
    () => true,
  )
