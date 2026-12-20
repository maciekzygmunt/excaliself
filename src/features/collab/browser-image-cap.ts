import { MAX_DRAWING_IMAGE_BYTES } from "./room-files"

export const IMAGE_CAP_META = "max-image-bytes"

/**
 * The instance's per-image cap, in the browser. Read from the root's meta tag
 * at load, before a client navigation can replace the head. Without the tag
 * only the server refuses.
 */
export const BROWSER_MAX_IMAGE_BYTES =
  (typeof document !== "undefined" &&
    Number(
      document.querySelector<HTMLMetaElement>(`meta[name="${IMAGE_CAP_META}"]`)
        ?.content,
    )) ||
  MAX_DRAWING_IMAGE_BYTES

/** For every editable `<Excalidraw>`, so its own check agrees with the server's. */
export const IMAGE_OPTIONS = { maxFileSizeBytes: BROWSER_MAX_IMAGE_BYTES }
