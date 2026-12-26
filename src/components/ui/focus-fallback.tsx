import { useLayoutEffect } from "react"

/**
 * Goes inside a dialog's or menu's popup. If what opened it is gone when it
 * closes, like the button of a deleted row, focus goes to the dialog it was in,
 * or else to the page.
 */
export function FocusFallback() {
  useLayoutEffect(() => {
    const opener = document.activeElement
    const dialog = opener?.closest<HTMLElement>(
      "[role=dialog], [role=alertdialog]",
    )
    return () => {
      // A frame later: Base UI first tries to return the focus itself.
      requestAnimationFrame(() => {
        const nowhere = document.activeElement === document.body
        if (!nowhere || !opener || opener.isConnected) return
        const target = dialog?.hasAttribute("data-open")
          ? dialog
          : (document.querySelector<HTMLElement>(".excalidraw-container") ??
            document.querySelector("main"))
        if (!target) return
        if (!target.hasAttribute("tabindex")) {
          target.tabIndex = -1
          target.addEventListener(
            "blur",
            () => target.removeAttribute("tabindex"),
            { once: true },
          )
        }
        target.focus({ preventScroll: true })
      })
    }
  }, [])
  return null
}
