import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, expect, test, vi } from "vitest"
import { EmbedDialog } from "./EmbedDialog"
import { HTML_LIMIT, HTML_LINK } from "./model"
import { embedPolicy } from "./website"

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})
afterEach(cleanup)

function openDialog(targets: string[] = []) {
  const api = {
    getSceneElements: () =>
      targets.map((id) => ({
        id,
        type: "embeddable",
        link: HTML_LINK,
        customData: { embedHtml: `<h1>${id}</h1>` },
      })),
  } as unknown as ExcalidrawImperativeAPI
  const save = vi.fn(() => true)
  render(
    <EmbedDialog
      api={api}
      policy={embedPolicy(["https://example.com"])}
      save={save}
      close={vi.fn()}
    />,
  )
  return save
}
const button = (name: string) => screen.getByRole("button", { name })

test("switching source keeps the editor controls and both drafts", () => {
  const save = openDialog()
  const url = "https://example.com/docs"
  const html = "<button>Next</button>"
  const insert = button("Insert embed")
  const website = button("Website")
  const code = button("HTML")
  fireEvent.change(screen.getByLabelText("Website URL"), {
    target: { value: url },
  })
  fireEvent.click(code)
  fireEvent.change(screen.getByLabelText("HTML + CSS"), {
    target: { value: html },
  })
  fireEvent.click(website)
  expect(screen.getByDisplayValue(url)).toBeTruthy()
  fireEvent.click(code)
  expect(screen.getByDisplayValue(html)).toBeTruthy()
  expect(button("Website")).toBe(website)
  expect(button("HTML")).toBe(code)
  expect(button("Insert embed")).toBe(insert)
  fireEvent.click(insert)
  expect(save).toHaveBeenCalledWith({ html, links: [] })
})

test("website previews require an explicit click for each approved URL", () => {
  const save = openDialog()
  const address = screen.getByLabelText("Website URL")
  const frame = () => screen.getByRole("dialog").querySelector("iframe")
  const enter = (value: string) =>
    fireEvent.change(address, { target: { value } })
  enter("example.com/first")
  expect(frame()).toBeNull()
  fireEvent.click(button("Load preview"))
  expect(frame()?.getAttribute("sandbox")).toBe("allow-scripts")
  const doc = new DOMParser().parseFromString(
    frame()?.srcdoc ?? "",
    "text/html",
  )
  expect(doc.querySelector("meta")?.content).toContain(
    "frame-src https://example.com",
  )
  expect(doc.querySelector("iframe")?.src).toBe("https://example.com/first")
  enter("example.com/second")
  expect(frame()).toBeNull()
  enter("https://blocked.invalid")
  expect(screen.queryByText("Load preview")).toBeNull()
  expect(frame()).toBeNull()
  enter("example.com/third")
  fireEvent.click(button("Insert embed"))
  expect(save).toHaveBeenCalledWith({ url: "https://example.com/third" })
})

test("an oversized paste stays editable and cannot be saved truncated", () => {
  const save = openDialog()
  fireEvent.click(button("HTML"))
  const html = "a".repeat(HTML_LIMIT + 1)
  fireEvent.change(screen.getByLabelText("HTML + CSS"), {
    target: { value: html },
  })
  expect(screen.getByRole("alert").textContent).toContain(String(HTML_LIMIT))
  expect(screen.getByDisplayValue(html)).toBeTruthy()
  fireEvent.click(button("Insert embed"))
  expect(save).not.toHaveBeenCalled()
})

test("a large list uses one destination picker and preserves the chosen control", async () => {
  const targets = Array.from({ length: 20 }, (_, i) => `Screen-${i}`)
  const save = openDialog(targets)
  fireEvent.click(button("HTML"))
  const html = "<button>Go</button>".repeat(80)
  fireEvent.change(screen.getByLabelText("HTML + CSS"), {
    target: { value: html },
  })
  const control = await screen.findByLabelText("Button")
  expect(screen.getAllByRole("combobox")).toHaveLength(2)
  fireEvent.change(control, { target: { value: "@Go (80)" } })
  fireEvent.change(screen.getByLabelText("Go (80)"), {
    target: { value: targets[2] },
  })
  fireEvent.click(button("Insert embed"))
  expect(save).toHaveBeenCalledWith({
    html,
    links: [{ button: "@Go (80)", to: targets[2] }],
  })
})

test("removing one of two anonymous buttons clears its ambiguous destination even on immediate save", async () => {
  const save = openDialog(["A", "B"])
  fireEvent.click(button("HTML"))
  const input = screen.getByLabelText("HTML + CSS")
  const go = "<button>Go</button>"
  fireEvent.change(input, { target: { value: go + go } })
  fireEvent.change(await screen.findByLabelText("Go"), {
    target: { value: "A" },
  })
  fireEvent.change(screen.getByLabelText("Go (2)"), { target: { value: "B" } })
  const picker = button("Choose a destination for “Go”")
  expect(picker.matches(":disabled")).toBe(false)
  fireEvent.change(input, { target: { value: go } })
  expect(picker.matches(":disabled")).toBe(true)
  expect(screen.getByLabelText("Go").matches(":disabled")).toBe(true)
  fireEvent.click(button("Insert embed"))
  expect(save).toHaveBeenCalledWith({ html: go, links: [] })
})
