// The instance's per-image cap, on the server. The browser reads the same
// number from `browser-image-cap`.

import { env } from "@/env"

/** Measured on decoded bytes, not base64, so "a 4 MB photo" fits. */
export const MAX_IMAGE_BYTES = env.MAX_IMAGE_MB * 1024 * 1024

/**
 * Refused on `content-length` alone: max image as a percent-encoded data URL
 * (up to 3 chars per byte; base64 is 4/3), plus envelope.
 */
export const MAX_UPLOAD_BODY_BYTES = 3 * MAX_IMAGE_BYTES + 1024
