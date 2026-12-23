export type Rasterize = (
  svg: string,
  fontPaths: string[],
) => Promise<Uint8Array>

/** `base`: a file URL to resolve the wasm packages from. */
export function createRasterizer(base: string): Rasterize
