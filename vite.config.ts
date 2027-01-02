import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import { join, relative } from "node:path"
import { fileURLToPath, URL } from "node:url"
import { paraglideVitePlugin } from "@inlang/paraglide-js"
import tailwindcss from "@tailwindcss/vite"
import { devtools } from "@tanstack/devtools-vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { nitro } from "nitro/vite"
import type { Plugin } from "vite"
import { defineConfig } from "vite"

/**
 * Nitro builds its crossws node adapter with no ws options, so ws would buffer
 * frames up to its 100 MiB default before the room handler sees them. That ws
 * is also a copy inside the crossws package, which the lockfile cannot update.
 * Wrap the adapter so it runs on this project's own ws server, which refuses
 * oversized frames from the header and closes with 1009.
 */
function wsFrameCap(): Plugin {
  const wrapperId = "\0ws-frame-cap"
  const socketServerId = fileURLToPath(
    new URL("./src/features/collab/socket-server.ts", import.meta.url),
  )
  let adapterId = ""
  return {
    name: "ws-frame-cap",
    resolveId: {
      // Before Vite's resolver, which would claim the import first.
      order: "pre",
      async handler(source, importer) {
        if (source !== "crossws/adapters/node") return
        const adapter = await this.resolve(source, importer, { skipSelf: true })
        if (!adapter) throw new Error("ws-frame-cap: crossws adapter not found")
        adapterId = adapter.id
        return wrapperId
      },
    },
    load(id) {
      if (id !== wrapperId) return
      return `import nodeAdapter from ${JSON.stringify(adapterId)}
import { createSocketServer } from ${JSON.stringify(socketServerId)}
export default (options) => nodeAdapter({
  ...options,
  wss: createSocketServer(options?.serverOptions),
})`
    },
  }
}

/**
 * Serve Excalidraw's fonts from the app instead of its esm.sh default, so
 * visitors never reach a third party. Excalidraw fetches them from
 * `${window.EXCALIDRAW_ASSET_PATH}fonts/...`; __root.tsx sets that global.
 */
function excalidrawFonts(): Plugin {
  const pkgDir = fileURLToPath(
    new URL("./node_modules/@excalidraw/excalidraw/", import.meta.url),
  )
  const { version } = JSON.parse(
    readFileSync(join(pkgDir, "package.json"), "utf8"),
  )
  const fontsDir = join(pkgDir, "dist/prod/fonts")
  // Under /assets/ for Nitro's immutable caching; versioned because some
  // font file names carry no hash.
  const buildBase = `assets/excalidraw-${version}/`
  return {
    name: "excalidraw-fonts",
    config: (_, { command }) => ({
      define: {
        // Dev serves the fonts straight from node_modules.
        __EXCALIDRAW_ASSET_PATH__: JSON.stringify(
          command === "serve" ? `/@fs${pkgDir}dist/prod/` : `/${buildBase}`,
        ),
      },
    }),
    async generateBundle() {
      if (this.environment.config.consumer !== "client") return
      const entries = await readdir(fontsDir, {
        recursive: true,
        withFileTypes: true,
      })
      for (const entry of entries) {
        if (!entry.isFile()) continue
        const path = join(entry.parentPath, entry.name)
        this.emitFile({
          type: "asset",
          fileName: `${buildBase}fonts/${relative(fontsDir, path)}`,
          source: await readFile(path),
        })
      }
    },
  }
}

/**
 * Emits the service worker with the offline page's chunks, found from the
 * bundle graph. The list also versions the worker, so a release replaces it.
 */
function offlineWorker(): Plugin {
  return {
    name: "offline-worker",
    apply: "build",
    generateBundle: {
      order: "post",
      async handler(_, bundle) {
        if (this.environment.config.consumer !== "client") return
        const assets = new Set<string>()
        const visit = (fileName: string) => {
          const chunk = bundle[fileName]
          if (assets.has(fileName) || chunk?.type !== "chunk") return
          assets.add(fileName)
          for (const css of chunk.viteMetadata?.importedCss ?? [])
            assets.add(css)
          chunk.imports.forEach(visit)
        }
        for (const chunk of Object.values(bundle))
          if (
            chunk.type === "chunk" &&
            chunk.moduleIds.some(
              (id) =>
                id.includes("/src/routes/offline.tsx") ||
                id.endsWith("/src/features/offline/OfflineWorkspace.tsx"),
            )
          )
            visit(chunk.fileName)
        if (assets.size === 0)
          this.error("The offline page's chunks are missing")
        const list = [...assets].sort().map((name) => `/${name}`)
        const worker = await readFile(
          new URL("./scripts/offline-worker.js", import.meta.url),
          "utf8",
        )
        const version = createHash("sha256")
          .update(worker)
          .update(JSON.stringify(list))
          .digest("hex")
          .slice(0, 16)
        this.emitFile({
          type: "asset",
          fileName: "offline-worker.js",
          source: `const OFFLINE_VERSION = "${version}"
const OFFLINE_ASSETS = ${JSON.stringify(list)}
${worker}`,
        })
      },
    },
  }
}

// Local build checks exercise the bundler without producing deployment assets.
const checkBuild = process.env.EXCALISELF_BUILD_CHECK === "1"

const config = defineConfig({
  // Nitro creates the actual compressed files. Skip Vite's gzip size estimates.
  build: { reportCompressedSize: false },
  // roughjs uses extensionless imports that Node cannot resolve directly.
  ssr: { noExternal: ["roughjs"] },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              // The code Excalidraw shares with the app. Left to the default
              // split, it sits in chunks that app changes rename, and every
              // chunk importing them is renamed too: each release would make
              // browsers download an unchanged Excalidraw again.
              groups: [
                {
                  // Every page needs these.
                  name: "vendor",
                  test: /vite.preload-helper|[\\/]node_modules[\\/](react|react-dom|scheduler|use-sync-external-store|@floating-ui[\\/]utils)[\\/]/,
                  priority: 1,
                },
                {
                  // Kept apart: sign-in does not need the rest.
                  name: "floating-ui",
                  test: /[\\/]node_modules[\\/]@floating-ui[\\/]/,
                },
              ],
            },
          },
        },
      },
    },
  },
  plugins: [
    // Compiles messages/*.json into src/paraglide; options in
    // project.inlang/paraglide.config.ts.
    paraglideVitePlugin({
      project: "./project.inlang",
      outdir: "./src/paraglide",
    }),
    tailwindcss(),
    devtools(),
    // `serverDir` turns on nitro's own file-based routing for the room
    // websocket (the app's pages stay with TanStack Start); `features.websocket`
    // wires the upgrade onto the app's existing port — no new ports, no new
    // env vars. Re-run docs/collab-websocket-smoke-test.md in both dev and the
    // built container after any nitro or TanStack Start upgrade.
    nitro({
      serverDir: "server",
      features: { websocket: true },
      // Precompressed at build time. Nitro has no runtime compression, so
      // src/server.ts compresses long drawings and the library.
      compressPublicAssets: checkBuild ? false : { gzip: true, brotli: true },
      rolldownConfig: {
        plugins: [wsFrameCap()],
        output: {
          codeSplitting: {
            groups: [
              {
                // The MCP image export draws with libraries Excalidraw also
                // bundles. Left to Nitro's groups, they join Excalidraw's
                // chunk, which then loads at startup and every request fails
                // with "window is not defined". A group of their own, taken
                // first, keeps Excalidraw off the server.
                name: "_libs/excalidraw-drawing",
                test: /[\\/]node_modules[\\/](roughjs|perfect-freehand|points-on-curve)[\\/]/,
                priority: 1,
              },
            ],
          },
        },
        checks: {
          // The server bundle inlines client libraries; their "use client"
          // directives mean nothing there and Rolldown warns on each one.
          moduleLevelDirective: false,
          // Nitro's chunk groups have no debugName, so the timing report
          // only adds a warning about the missing label.
          bundlerTimings: false,
        },
      },
    }),
    tanstackStart({
      router: {
        // Keep co-located *.test.tsx files out of route scanning so the
        // generator does not warn that they "do not export a Route".
        routeFileIgnorePattern: "\\.test\\.",
      },
    }),
    viteReact(),
    excalidrawFonts(),
    offlineWorker(),
  ],
})

export default config
