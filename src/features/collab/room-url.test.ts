import { expect, test } from "vitest"
import {
  roomFileUrl,
  roomPathForDrawing,
  roomPathForToken,
  roomSocketUrl,
} from "./room-url"

test("the room socket url follows the page's own origin and scheme", () => {
  const room = roomPathForToken("abc")
  expect(
    roomSocketUrl(
      room,
      { protocol: "https:", host: "draw.example.com" },
      "a.b",
    ),
  ).toBe("wss://draw.example.com/ws/rooms/abc?have=a.b")
  expect(
    roomSocketUrl(room, { protocol: "http:", host: "localhost:3000" }, ""),
  ).toBe("ws://localhost:3000/ws/rooms/abc?have=")
})

test("a Team drawing's room is reached by its id", () => {
  const room = roomPathForDrawing("d1")
  expect(
    roomSocketUrl(room, { protocol: "http:", host: "localhost:3000" }, ""),
  ).toBe("ws://localhost:3000/ws/drawings/d1?have=")
  expect(roomFileUrl(room, "file-1")).toBe("/api/drawings/d1/files/file-1")
})

test("a token is escaped into the path rather than pasted in raw", () => {
  expect(
    roomSocketUrl(
      roomPathForToken("a/../b"),
      { protocol: "http:", host: "localhost:3000" },
      "",
    ),
  ).toBe("ws://localhost:3000/ws/rooms/a%2F..%2Fb?have=")
})

test("both segments are escaped rather than pasted in raw", () => {
  expect(roomFileUrl(roomPathForToken("a/../b"), "../secret")).toBe(
    "/api/rooms/a%2F..%2Fb/files/..%2Fsecret",
  )
})
