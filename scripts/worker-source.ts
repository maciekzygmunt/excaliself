import { build, type Plugin } from "vite"

const SUFFIX = "?worker-source"

/**
 * `import source from "./x.worker.ts?worker-source"`: the file with all its
 * imports, bundled to one string for a Node worker thread. The same in dev,
 * tests and the built server, which so has no worker file to emit or find.
 */
export function workerSource(): Plugin {
  return {
    name: "worker-source",
    async load(id) {
      if (!id.endsWith(SUFFIX)) return
      const { alias } = this.environment.config.resolve
      const result = await build({
        configFile: false,
        logLevel: "error",
        resolve: { alias },
        ssr: { noExternal: true },
        build: {
          ssr: id.slice(0, -SUFFIX.length),
          write: false,
          minify: true,
          rolldownOptions: { output: { codeSplitting: false } },
        },
      })
      const [bundle] = Array.isArray(result) ? result : [result]
      if (!("output" in bundle)) return this.error("No worker bundle")
      const [chunk] = bundle.output
      for (const file of chunk.moduleIds) this.addWatchFile(file)
      return `export default ${JSON.stringify(chunk.code)}`
    },
  }
}
