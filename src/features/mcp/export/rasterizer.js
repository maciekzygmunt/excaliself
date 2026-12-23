// SVG to PNG with resvg (WebAssembly, so the same build runs on every
// platform). resvg can't read woff2, so the fonts are decoded to TrueType
// first. Plain JavaScript that imports only Node built-ins: png.ts also runs
// this file's text as a worker thread, which then needs no bundling.

import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"

/**
 * Both wasm packages load from the node_modules around `base` when first
 * used, not from the bundle: wawoff2 is Emscripten CommonJS that breaks once
 * bundled, and resvg reads its .wasm beside itself. The Dockerfile copies both.
 */
export function createRasterizer(base) {
  const require = createRequire(base)
  let resvg
  // Kept for good: every font file decoded is 23 MB.
  const fonts = new Map()

  async function loadResvg() {
    if (!resvg) {
      const module = require("@resvg/resvg-wasm")
      await module.initWasm(
        await readFile(require.resolve("@resvg/resvg-wasm/index_bg.wasm")),
      )
      resvg = module
    }
    return resvg
  }

  async function decodeFont(path) {
    let font = fonts.get(path)
    if (!font) {
      const decompress = require("wawoff2/decompress.js")
      // A view into wawoff2's wasm heap, which its next call overwrites.
      font = (await decompress(await readFile(path))).slice()
      fonts.set(path, font)
    }
    return font
  }

  async function render(svg, fontPaths) {
    const { Resvg } = await loadResvg()
    const fontBuffers = []
    for (const path of fontPaths) fontBuffers.push(await decodeFont(path))
    const renderer = new Resvg(svg, {
      font: { fontBuffers, defaultFontFamily: "Liberation Sans" },
    })
    try {
      const image = renderer.render()
      const png = image.asPng()
      image.free()
      return png
    } finally {
      renderer.free()
    }
  }

  // One render at a time, so wasm loads once and font decodes don't overlap.
  let last = Promise.resolve()
  return (svg, fontPaths) => {
    const png = last.then(() => render(svg, fontPaths))
    last = png.catch(() => {})
    return png
  }
}

/** The worker thread's side: png.ts posts jobs, this posts PNGs back. */
export function serveRasterizer(port, base) {
  const rasterize = createRasterizer(base)
  port.on("message", async ({ id, svg, fontPaths }) => {
    try {
      const png = await rasterize(svg, fontPaths)
      port.postMessage({ id, png }, [png.buffer])
    } catch (error) {
      port.postMessage({ id, error: String(error?.message ?? error) })
    }
  })
  port.postMessage("ready")
}
