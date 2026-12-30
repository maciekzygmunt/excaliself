import type { AppState } from "@excalidraw/excalidraw/types"

/** How long after an input its work may go on, such as a throttled move. */
export const ACTIVE_MS = 1_000

/**
 * Everything a person can start a change with. `blur` commits a field, and
 * `message` is a button in an embed.
 */
export const INPUT_EVENTS = [
  "pointerdown",
  "pointerup",
  "pointercancel",
  "click",
  "contextmenu",
  "keydown",
  "keyup",
  "input",
  "change",
  "copy",
  "cut",
  "paste",
  "drop",
  "blur",
  "message",
] as const

/** Whether the person at this tab may be changing the drawing. */
export function createActivity() {
  const pressed = new Set<number>()
  let lastInput = Number.NEGATIVE_INFINITY

  return {
    saw(event: Event) {
      lastInput = performance.now()
      if (event.type === "pointerdown")
        pressed.add((event as PointerEvent).pointerId)
      if (event.type === "pointerup" || event.type === "pointercancel")
        pressed.delete((event as PointerEvent).pointerId)
    },

    /** Some edits go on between inputs, or follow a pointer that isn't down. */
    isGoingOn: (state: AppState | undefined) =>
      pressed.size > 0 ||
      performance.now() - lastInput < ACTIVE_MS ||
      !!(
        // Also a press from before this tab joined.
        state?.cursorButton === "down" ||
        state?.editingTextElement ||
        state?.multiElement ||
        state?.selectedLinearElement?.isEditing ||
        state?.croppingElementId ||
        state?.editingFrame
      ),
  }
}
