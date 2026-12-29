// Use as the server branch of an import.meta.env.SSR conditional at each
// call site. Vite can then discard the editor imports before bundling.
export async function clientOnlyImport(): Promise<never> {
  throw new Error("The drawing editor is only available in a browser")
}
