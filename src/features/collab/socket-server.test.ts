import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, expect, test } from "vitest"
import { FRAME_TOO_LARGE_CLOSE_CODE, MAX_FRAME_BYTES } from "./frame-cap"
import { createSocketServer } from "./socket-server"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** Upgrades onto the socket server the way the adapter does. Answers each frame with its size. */
async function listen(wss = createSocketServer()) {
  const server = createServer()
  server.on("upgrade", (request, socket, head) =>
    wss.handleUpgrade(request, socket, head, (ws) => {
      // ws reports a refused frame here too. Unheard, it would throw.
      ws.on("error", () => {})
      ws.on("message", (data: Buffer) => ws.send(String(data.length)))
    }),
  )
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  cleanups.push(() => {
    for (const ws of wss.clients) ws.terminate()
    server.close()
  })
  return `ws://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** Sends one frame. Resolves with the answer, or with the close code when none comes. */
function answerTo(url: string, frame: string) {
  return new Promise<string | number>((resolve) => {
    const socket = new WebSocket(url)
    socket.addEventListener("open", () => socket.send(frame))
    socket.addEventListener("message", (event) => {
      resolve(String(event.data))
      socket.close()
    })
    socket.addEventListener("close", (event) => resolve(event.code))
  })
}

test("a frame at the cap arrives, and one past it closes the socket with 1009", async () => {
  const url = await listen()
  expect(await answerTo(url, "a".repeat(MAX_FRAME_BYTES))).toBe(
    String(MAX_FRAME_BYTES),
  )
  expect(await answerTo(url, "a".repeat(MAX_FRAME_BYTES + 1))).toBe(
    FRAME_TOO_LARGE_CLOSE_CODE,
  )
})

test("the adapter's options cannot raise the cap", async () => {
  const url = await listen(
    createSocketServer({ maxPayload: MAX_FRAME_BYTES * 2 }),
  )
  expect(await answerTo(url, "a".repeat(MAX_FRAME_BYTES + 1))).toBe(
    FRAME_TOO_LARGE_CLOSE_CODE,
  )
})
