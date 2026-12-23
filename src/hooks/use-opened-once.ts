import { useState } from "react"

/**
 * True from the first time `open` is true. Mount a dialog or menu's content on
 * it: nothing renders before it's needed, and it still animates out.
 */
export function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  return open || opened
}
