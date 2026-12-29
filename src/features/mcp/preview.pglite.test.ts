// @vitest-environment node
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server"
import { count, eq } from "drizzle-orm"
import { beforeAll, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawingFiles, drawings, users } from "@/db/schema"
import { drawingEdits } from "@/features/drawing-edits/store"
import { insertDrawing } from "@/features/drawings/create"
import { insertFolder } from "@/features/folders/create"
import * as folders from "@/features/folders/list"
import { createMcpServer, type Member } from "./tools"

vi.mock("@/db", () => ({ db: undefined }))

// Lets a test make create_drawing's preview fail.
const failures = vi.hoisted(() => ({ review: false }))
vi.mock("./review/review", async (importOriginal) => {
  const original = await importOriginal<typeof import("./review/review")>()
  return {
    ...original,
    reviewScene: (...args: Parameters<typeof original.reviewScene>) =>
      failures.review
        ? Promise.reject(new Error("renderer down"))
        : original.reviewScene(...args),
  }
})

type Content = { type: string; text?: string; data?: string }
const PNG = "iVBORw0KGgo"

let db: Db
const origin = "http://localhost"
let rpcId = 0

beforeAll(async () => {
  db = await createPreviewDb()
})

async function call(
  name: string,
  args: object,
  member: Omit<Member, "client" | "spaceIds"> = demoAdmin,
) {
  const server = createMcpServer(
    db,
    { ...member, client: "test", spaceIds: null },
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
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++rpcId,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
    )
    const { result } = await response.json()
    return result as { content: Content[]; isError?: boolean }
  } finally {
    await server.close()
  }
}

async function tool(name: string, args: object) {
  const result = await call(name, args)
  expect(result.isError, result.content[0].text).not.toBe(true)
  return {
    json: JSON.parse(result.content[0].text as string),
    images: result.content.filter((item) => item.type === "image"),
  }
}

const drawingCount = async () =>
  (await db.select({ n: count() }).from(drawings))[0].n

const crowded = {
  style: { roughness: 0, fontFamily: "normal" },
  elements: [
    { type: "rectangle", id: "web", x: 0, y: 0, label: "Web" },
    { type: "rectangle", id: "cache", x: 250, y: 0, label: "Cache" },
    { type: "rectangle", id: "api", x: 500, y: 0, label: "API" },
    { type: "arrow", from: "web", to: "api" },
    { type: "rectangle", x: 520, y: 30, label: "Queue" },
  ],
}
const tidy = {
  style: { roughness: 0, fontFamily: "normal" },
  direction: "LR",
  elements: [
    { type: "rectangle", id: "web", label: "Web" },
    { type: "rectangle", id: "cache", label: "Cache" },
    { type: "rectangle", id: "api", label: "API" },
    { type: "rectangle", id: "queue", label: "Queue" },
    { type: "arrow", from: "web", to: "api" },
    { type: "arrow", from: "api", to: "cache" },
    { type: "arrow", from: "api", to: "queue" },
  ],
}

test("preview_drawing shows a bad layout and its fix without saving anything", async () => {
  const before = await drawingCount()

  const bad = await tool("preview_drawing", crowded)
  expect(bad.json.saved).toBe(false)
  expect(bad.images).toHaveLength(1)
  expect(bad.images[0].data?.startsWith(PNG)).toBe(true)
  expect(Math.max(bad.json.image.width, bad.json.image.height)).toBeLessThan(
    1600,
  )
  const byKind = Object.fromEntries(
    bad.json.issues.map((issue: { kind: string; elements: string[] }) => [
      issue.kind,
      issue.elements,
    ]),
  )
  expect(byKind["arrow-crosses-shape"]).toEqual([
    "elements[3]",
    'elements[1] (id "cache")',
  ])
  expect(byKind.overlap).toEqual(["elements[4]", 'elements[2] (id "api")'])

  const good = await tool("preview_drawing", tidy)
  expect(good.json.issues).toEqual([])
  expect(await drawingCount()).toBe(before)
})

test("create_drawing attaches its picture and issues, or skips them on request", async () => {
  const created = await tool("create_drawing", { name: "Tidy", ...tidy })
  expect(created.json.url).toBe(`${origin}/draw/${created.json.id}`)
  expect(created.json.issues).toEqual([])
  expect(created.images).toHaveLength(1)
  // A fresh build of the same input should reproduce the preview exactly.
  const preview = await tool("preview_drawing", tidy)
  expect(preview.images[0].data === created.images[0].data).toBe(true)

  const plain = await call("create_drawing", {
    name: "Plain",
    ...crowded,
    feedback: false,
  })
  expect(plain.content).toHaveLength(1)
  expect(Object.keys(JSON.parse(plain.content[0].text as string))).toEqual([
    "id",
    "name",
    "space",
    "folder",
    "elements",
    "url",
  ])

  // Element ids, since the elements now exist.
  const crowdedCreated = await tool("create_drawing", {
    name: "Crowded",
    ...crowded,
  })
  expect(crowdedCreated.json.issues[0].elements[0]).toMatch(
    /^\S+ \(elements\[\d\]/,
  )
})

test("create_drawing still reports the new drawing when its preview fails", async () => {
  failures.review = true
  try {
    const before = await drawingCount()
    const result = await tool("create_drawing", { name: "Once", ...tidy })
    expect(result.json.id).toBeTruthy()
    expect(result.json.feedbackError).toMatch(/Created, but the preview failed/)
    expect(result.images).toEqual([])
    expect(await drawingCount()).toBe(before + 1)
  } finally {
    failures.review = false
  }
})

test("create_folder only looks up paths for nested folders", async () => {
  const lookup = vi.spyOn(folders, "listFolderRefs")
  try {
    const { json: root } = await tool("create_folder", {
      name: "  Plans  ",
      space: "team",
    })
    expect(root).toEqual({
      id: expect.any(String),
      path: "Plans",
      space: "team",
    })
    expect(lookup).not.toHaveBeenCalled()
    const { json: child } = await tool("create_folder", {
      name: "Drafts",
      parentId: root.id,
    })
    expect(lookup).toHaveBeenCalledOnce()
    expect(child).toEqual({
      id: expect.any(String),
      path: "Plans / Drafts",
      space: "team",
    })
  } finally {
    lookup.mockRestore()
  }
})

test("a failed folder lookup after creation still returns the saved drawing", async () => {
  const folder = await insertFolder(db, demoAdmin.id, {
    parentId: null,
    name: "Tests",
    space: "private",
  })
  const before = await drawingCount()
  const lookup = vi
    .spyOn(folders, "listFolderRefs")
    .mockImplementationOnce(() => {
      throw new Error("lookup failed")
    })
  try {
    const { json } = await tool("create_drawing", {
      ...tidy,
      name: "Once",
      folderId: folder.id,
    })
    expect(json.id).toBeTruthy()
    expect(json.url).toBe(`${origin}/draw/${json.id}`)
    expect(await drawingCount()).toBe(before + 1)
  } finally {
    lookup.mockRestore()
  }
})

test("preview_drawing_edit proposes nothing, and edit_drawing still waits for Apply", async () => {
  const { json: created } = await tool("create_drawing", {
    name: "Edit me",
    ...tidy,
  })
  const [row] = await db
    .select({ data: drawings.data, updatedAt: drawings.updatedAt })
    .from(drawings)
    .where(eq(drawings.id, created.id))
  const scene = JSON.parse(row.data as string).elements as {
    id: string
    type: string
    x: number
    y: number
    originalText?: string
    containerId?: string
  }[]
  const shape = (label: string) => {
    const text = scene.find((element) => element.originalText === label)
    return scene.find((element) => element.id === text?.containerId) as {
      id: string
      x: number
      y: number
    }
  }
  const queue = shape("Queue")
  const api = shape("API")

  const bad = await tool("preview_drawing_edit", {
    id: created.id,
    add: [{ type: "rectangle", x: api.x + 20, y: api.y + 20, label: "Worker" }],
    remove: [queue.id],
    view: "changes",
  })
  expect(bad.json.saved).toBe(false)
  expect(bad.json.changes).toContain('Remove rectangle "Queue"')
  expect(bad.images).toHaveLength(1)
  const issues = bad.json.issues as { kind: string; elements: string[] }[]
  expect(issues.find((i) => i.kind === "overlap")?.elements).toEqual([
    "add[0]",
    api.id,
  ])
  expect(issues.some((i) => i.kind === "detached-arrow")).toBe(true)
  // The drawing is clean and in Nunito; the new box would be neither.
  expect(
    issues.filter((i) => i.kind === "style-mismatch").map((i) => i.elements),
  ).toEqual([["add[0]"], ["add[0]"]])
  expect(drawingEdits.pending(demoAdmin.id, created.id)).toBeNull()

  const fix = {
    id: created.id,
    add: [
      {
        type: "rectangle",
        x: api.x,
        y: api.y + 200,
        label: "Worker",
        roughness: 0,
        fontFamily: "normal",
      },
    ],
  }
  expect((await tool("preview_drawing_edit", fix)).json.issues).toEqual([])
  const [after] = await db
    .select({ data: drawings.data, updatedAt: drawings.updatedAt })
    .from(drawings)
    .where(eq(drawings.id, created.id))
  expect(after).toEqual(row)

  // The real proposal is unchanged: pending until the member decides, and
  // a later preview doesn't replace it.
  const wait = vi.spyOn(drawingEdits, "wait").mockResolvedValueOnce(null)
  const proposed = await tool("edit_drawing", {
    ...fix,
    summary: "Add a worker",
  })
  wait.mockRestore()
  expect(proposed.json.status).toBe("pending")
  await tool("preview_drawing_edit", fix)
  expect(drawingEdits.pending(demoAdmin.id, created.id)?.id).toBe(
    proposed.json.editId,
  )
})

test("previewing an image edit needs no open canvas and stores no files", async () => {
  const { json: drawing } = await tool("create_drawing", {
    name: "Image preview",
    feedback: false,
  })
  const { images } = await tool("preview_drawing", tidy)
  const { json, images: preview } = await tool("preview_drawing_edit", {
    id: drawing.id,
    images: [
      { dataUrl: `data:image/png;base64,${images[0].data}`, x: 0, y: 0 },
    ],
  })
  expect(json.notes).toBeUndefined()
  expect(preview[0].data?.startsWith(PNG)).toBe(true)
  expect(drawingEdits.pending(demoAdmin.id, drawing.id)).toBeNull()
  expect(
    await db
      .select()
      .from(drawingFiles)
      .where(eq(drawingFiles.drawingId, drawing.id)),
  ).toEqual([])
})

test("preview_drawing_edit follows the drawing's access rules", async () => {
  await db
    .insert(users)
    .values({ id: "other", email: "o@example.com", name: "O" })
  const hidden = await insertDrawing(db, "other", {
    name: "Not yours",
    folderId: null,
    space: "private",
    elements: [],
  })
  const denied = await call("preview_drawing_edit", {
    id: hidden.id,
    add: [{ type: "text", x: 0, y: 0, text: "Hi" }],
  })
  expect(denied.isError).toBe(true)
  expect(denied.content[0].text).toMatch(/No drawing has that id/)

  const empty = await call("preview_drawing_edit", { id: hidden.id })
  expect(empty.isError).toBe(true)
  expect(empty.content[0].text).toMatch(/Nothing to change/)
})

test("neither preview exposes the Team library to non-members", async () => {
  const member = { id: "guest", name: "Guest", email: "guest@example.com" }
  await db.insert(users).values(member)
  const { id } = await insertDrawing(db, member.id, {
    name: "Private",
    folderId: null,
    space: "private",
    elements: [],
  })
  const libraryItems = [{ id: "button", x: 0, y: 0 }]
  for (const result of [
    await call("preview_drawing", { libraryItems }, member),
    await call("preview_drawing_edit", { id, libraryItems }, member),
  ]) {
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain("only for members of Team")
  }
})

test("HTML screens report overflow and buttons without a destination", async () => {
  const long = `<h1>Terms</h1><p>${"Long legal text. ".repeat(120)}</p><button id=ok>OK</button>`
  const { json } = await tool("preview_drawing", {
    embeds: [{ html: long, width: 320, height: 300 }],
  })
  expect(json.issues.map((issue: { kind: string }) => issue.kind)).toEqual([
    "screen-overflow",
  ])
  expect(json.screens).toEqual([
    {
      element: "embeds[0]",
      title: "Terms",
      render: "wireframe",
      buttonsWithoutDestination: ["ok"],
    },
  ])
  expect(json.notes[0]).toMatch(/wireframes/)
})

test("the built-in preview draws sanitized HTML without running scripts or fetching", async () => {
  let requests = 0
  const server = createServer((_, response) => {
    requests++
    response.end()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  try {
    const html = `<style>body{background:url(http://127.0.0.1:${port}/bg.png)}@import url(http://127.0.0.1:${port}/x.css);</style><h1>Paid</h1><img src="http://127.0.0.1:${port}/a.png"><script>document.body.innerHTML="<p>${"x ".repeat(4000)}</p>"</script>`
    const { json, images } = await tool("preview_drawing", {
      embeds: [{ html, width: 300, height: 200 }],
    })
    expect(json.screens[0].render).toBe("wireframe")
    // The script would have overflowed the screen.
    expect(json.issues).toEqual([])
    expect(json.screens[0].removed).toEqual(
      expect.arrayContaining(["<script>", "CSS url() and @import (blocked)"]),
    )
    expect(images).toHaveLength(1)
    expect(requests).toBe(0)
  } finally {
    server.close()
  }
})
