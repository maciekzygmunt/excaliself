import { expect, test } from "vitest"
import { assistantOf, claudeCanReach, cloudCanReach } from "./assistants"

test("assistantOf names the client from its redirect host or name", () => {
  expect(assistantOf({ clientName: "Claude", redirectHost: "claude.ai" })).toBe(
    "claude",
  )
  expect(
    assistantOf({ clientName: "ChatGPT", redirectHost: "chatgpt.com" }),
  ).toBe("chatgpt")
  expect(
    assistantOf({
      clientName: "Claude Code (excaliself)",
      redirectHost: "localhost:53124",
    }),
  ).toBe("claude-code")
  expect(
    assistantOf({ clientName: "Cursor", redirectHost: "localhost:4000" }),
  ).toBe("other")
})

test("cloudCanReach needs public HTTPS on a name or a public IPv4", () => {
  expect(cloudCanReach("https://draw.example.com")).toBe(true)
  expect(cloudCanReach("https://203.0.113.7")).toBe(true)
  expect(cloudCanReach("https://box.tail1234.ts.net")).toBe(true)

  expect(cloudCanReach("http://draw.example.com")).toBe(false)
  expect(cloudCanReach("https://localhost:3000")).toBe(false)
  expect(cloudCanReach("https://nas.local")).toBe(false)
  expect(cloudCanReach("https://draw.home.arpa")).toBe(false)
  expect(cloudCanReach("https://192.168.1.20")).toBe(false)
  expect(cloudCanReach("https://172.20.0.5")).toBe(false)
  expect(cloudCanReach("https://100.101.102.103")).toBe(false)
  expect(cloudCanReach("https://[2001:db8::1]")).toBe(false)
})

test("claudeCanReach also needs port 443", () => {
  expect(claudeCanReach("https://draw.example.com")).toBe(true)
  expect(claudeCanReach("https://draw.example.com:443")).toBe(true)
  expect(claudeCanReach("https://draw.example.com:8443")).toBe(false)
})
