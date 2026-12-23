// A drawing as an image file: SVG with its fonts embedded, or PNG.

import { rasterize } from "./png"
import { type ExportOptions, type FileSource, renderSvg } from "./svg"

export type ImageFormat = "svg" | "png"

export type ExportedImage = {
  mimeType: "image/svg+xml" | "image/png"
  data: Buffer
  /** In pixels, scale included. */
  width: number
  height: number
}

/** Null when the drawing has nothing to draw. */
export async function exportImage(
  elements: readonly Record<string, unknown>[],
  files: FileSource,
  options: Omit<ExportOptions, "target"> & { format: ImageFormat },
): Promise<ExportedImage | null> {
  const rendered = await renderSvg(elements, files, {
    ...options,
    target: options.format,
  })
  if (!rendered) return null
  const { svg, fontFiles } = rendered
  const width = Math.round(rendered.width)
  const height = Math.round(rendered.height)
  if (options.format === "svg") {
    return {
      mimeType: "image/svg+xml",
      data: Buffer.from(svg),
      width,
      height,
    }
  }
  const png = await rasterize(svg, fontFiles)
  return {
    mimeType: "image/png",
    data: Buffer.from(png.buffer, png.byteOffset, png.byteLength),
    width,
    height,
  }
}
