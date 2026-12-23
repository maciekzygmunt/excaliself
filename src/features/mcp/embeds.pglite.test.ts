// @vitest-environment node
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server"
import { expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import { createPreviewDb } from "@/db/preview"
import { createMcpServer } from "./tools"

vi.mock("@/db", () => ({ db: undefined }))

test("a fresh MCP client can discover, create and inspect a clickable prototype", async () => {
  const db = await createPreviewDb()
  const origin = "http://localhost"
  let id = 0
  async function rpc(method: string, params: object = {}) {
    const server = createMcpServer(
      db,
      { ...demoAdmin, client: "test", spaceIds: null },
      origin,
    )
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      sessionIdGenerator: undefined,
    })
    await server.connect(transport)
    try {
      const response = await transport.handleRequest(
        new Request(`${origin}/api/mcp`, {
          method: "POST",
          headers: {
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
        }),
      )
      const { result, error } = await response.json()
      expect(error).toBeUndefined()
      return result
    } finally {
      await server.close()
    }
  }
  async function tool(name: string, args: object) {
    const result = await rpc("tools/call", { name, arguments: args })
    const text = result.content[0].text
    expect(result.isError, text).not.toBe(true)
    return text
  }
  const init = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  })
  expect(init.instructions).toMatch(
    /clickable prototypes.*create_drawing.*embeds.*edit_drawing/,
  )
  const { tools } = await rpc("tools/list")
  const find = (name: string) =>
    tools.find((tool: { name: string }) => tool.name === name)
  for (const name of ["create_drawing", "edit_drawing"]) {
    const field = find(name).inputSchema.properties.embeds
    expect(field.items.required).toEqual(["html"])
    expect(field.description).toMatch(/clickable/i)
  }

  // Exercise the example as delivered to the agent, without supplying coordinates.
  const example = find("create_drawing").description.match(
    /set "embeds" to (\[.*?\])\. /,
  )
  expect(example).toBeTruthy()
  const embeds = JSON.parse(example[1])
  const created = JSON.parse(
    await tool("create_drawing", { name: "Checkout", embeds }),
  )
  expect(created.elements).toBe(2)
  expect(created.url).toBe(`${origin}/draw/${created.id}`)
  const { home, cart } = created.screenIds
  expect(home).not.toBe(cart)
  const summary = await tool("read_drawing", { id: created.id })
  expect(summary).toContain(home)
  expect(summary).toContain(cart)
  expect(summary).toContain('buttons "next" → S2')
  expect(summary).toContain('buttons "back" → S1')
  for (const [embedId, button, to] of [
    [home, "next", cart],
    [cart, "back", home],
  ]) {
    const screen = JSON.parse(
      await tool("read_drawing", { id: created.id, embedId }),
    )
    expect(screen.buttons[0].key).toBe(button)
    expect(screen.links).toEqual([{ button, to }])
  }
  const failed = await rpc("tools/call", {
    name: "create_drawing",
    arguments: { name: "Broken", embeds: [embeds[0]] },
  })
  expect(failed.isError).toBe(true)
  expect(failed.content[0].text).toMatch(/destination/)
}, 30_000)
