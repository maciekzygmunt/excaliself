// @vitest-environment node
// (wawoff2 rejects jsdom's typed arrays.)
import { EventEmitter } from "node:events"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { afterEach, expect, test, vi } from "vitest"
import { exportImage } from "./image"

const label = {
  id: "label",
  type: "text",
  x: 0,
  y: 0,
  width: 120,
  height: 25,
  text: "Hello 漢字",
  fontSize: 20,
  fontFamily: 5,
}
afterEach(() => {
  vi.doUnmock("node:worker_threads")
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const options = {
  darkMode: false,
  background: true,
  backgroundColor: "#ffffff",
  padding: 10,
  scale: 2,
}

test("renders a PNG at the scaled size", async () => {
  const image = await exportImage([label], new Map(), {
    ...options,
    format: "png",
  })
  const png = image?.data ?? Buffer.alloc(0)
  expect(png.subarray(1, 4).toString()).toBe("PNG")
  // IHDR holds the pixel size: (120 + 2 × 10) × 2 by (25 + 2 × 10) × 2.
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([280, 90])
  expect(image).toMatchObject({ width: 280, height: 90 })
})

test("draws CJK text after an arrow or an emoji", async () => {
  const render = async (text: string) =>
    (
      await exportImage([{ ...label, text }], new Map(), {
        ...options,
        format: "png",
      })
    )?.data
  // Were the last CJK character left blank, both images would be the same.
  for (const text of ["→ 漢字", "👩‍💻 漢字", "漢😀字"])
    expect(await render(text)).not.toEqual(await render(text.slice(0, -1)))
})

test("draws the same PNG when no worker can start", async () => {
  const render = () =>
    exportImage([label], new Map(), { ...options, format: "png" })
  const inWorker = await render()
  vi.resetModules()
  vi.doMock("node:worker_threads", () => ({
    Worker: class {
      constructor() {
        throw new Error("no threads")
      }
    },
  }))
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  const { exportImage: exportHere } = await import("./image")
  const here = await exportHere([label], new Map(), {
    ...options,
    format: "png",
  })
  expect(warn).toHaveBeenCalled()
  expect(here).toEqual(inWorker)
})

test("a stuck worker is replaced, and an idle one lets the process exit", async () => {
  const workers: FakeWorker[] = []
  class FakeWorker extends EventEmitter {
    holdsProcess = true
    jobs: { id: number }[] = []
    constructor() {
      super()
      workers.push(this)
      queueMicrotask(() => this.emit("message", "ready"))
    }
    // As in Node: a "message" listener holds the process again.
    on(event: string, listener: (...args: never[]) => void) {
      if (event === "message") this.holdsProcess = true
      return super.on(event, listener as (...args: unknown[]) => void)
    }
    ref() {
      this.holdsProcess = true
    }
    unref() {
      this.holdsProcess = false
    }
    postMessage(job: { id: number }) {
      this.jobs.push(job)
    }
    terminate() {
      this.emit("exit", 1)
    }
  }
  vi.resetModules()
  vi.doMock("node:worker_threads", () => ({ Worker: FakeWorker }))
  const { rasterize } = await import("./png")
  vi.useFakeTimers()

  const stuck = [rasterize("<svg/>", []), rasterize("<svg/>", [])]
  const settled = Promise.allSettled(stuck)
  await vi.waitFor(() => expect(workers[0]?.jobs).toHaveLength(2))
  expect(workers[0].holdsProcess).toBe(true)
  await vi.advanceTimersByTimeAsync(120_000)
  expect((await settled).map(({ status }) => status)).toEqual([
    "rejected",
    "rejected",
  ])

  const next = rasterize("<svg/>", [])
  await vi.waitFor(() => expect(workers[1]?.jobs).toHaveLength(1))
  const png = new Uint8Array([1])
  workers[1].emit("message", { id: workers[1].jobs[0].id, png })
  expect(await next).toBe(png)
  expect(workers[1].holdsProcess).toBe(false)
})

test("a drawing that is too big fails before its images load", async () => {
  const load = vi.fn(async () => new Map())
  await expect(
    exportImage([{ ...label, width: 3000, height: 3000 }], load, {
      ...options,
      format: "png",
    }),
  ).rejects.toThrow("Use a smaller scale")
  expect(await exportImage([], load, { ...options, format: "png" })).toBeNull()
  expect(load).not.toHaveBeenCalled()
})

test("refuses a PNG over 4096 × 4096 pixels", async () => {
  await expect(
    exportImage([{ ...label, width: 3000, height: 3000 }], new Map(), {
      ...options,
      format: "png",
    }),
  ).rejects.toThrow("Use a smaller scale, or SVG")
})

test("draws an image at its own size in a wider PNG", async () => {
  // A 400 × 300 image, red on the left half and blue on the right.
  const halves = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="200" height="300" fill="#f00"/><rect x="200" width="200" height="300" fill="#00f"/></svg>`
  const files = new Map([
    [
      "file",
      {
        mimeType: "image/svg+xml",
        dataURL: `data:image/svg+xml;base64,${Buffer.from(halves).toString("base64")}`,
      },
    ],
  ])
  const scene = [
    { id: "image", type: "image", x: 0, y: 0, width: 400, height: 300 },
    { id: "far", type: "rectangle", x: 1150, y: 0, width: 50, height: 50 },
  ].map((element) => ({ ...element, fileId: "file", scale: [1, 1] }))
  const image = await exportImage(scene, files, {
    ...options,
    padding: 0,
    scale: 1,
    format: "png",
  })
  expect(image).toMatchObject({ width: 1200, height: 300 })

  const require = createRequire(import.meta.url)
  // Imported, so it isn't the instance the test without a worker loads.
  const { initWasm, Resvg } = await import("@resvg/resvg-wasm")
  await initWasm(readFile(require.resolve("@resvg/resvg-wasm/index_bg.wasm")))
  const png = `data:image/png;base64,${image?.data.toString("base64")}`
  const pixels = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="300"><image href="${png}" width="1200" height="300"/></svg>`,
  ).render().pixels as Uint8Array
  const rgb = (x: number, y: number) =>
    [...pixels.subarray((y * 1200 + x) * 4, (y * 1200 + x) * 4 + 3)].join()
  expect([rgb(100, 150), rgb(300, 150)]).toEqual(["255,0,0", "0,0,255"])
})
