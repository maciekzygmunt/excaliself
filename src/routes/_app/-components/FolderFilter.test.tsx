import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import type { GalleryScope } from "@/components/drawing-gallery/browse"
import type { Folder } from "@/features/folders/queries"
import { FolderFilter } from "./FolderFilter"

afterEach(cleanup)

const folder = (id: string, name: string, parentId: string | null = null) =>
  ({ id, name, parentId }) as Folder

// Two folders share a name, at different depths.
const folders = [
  folder("arch-g", "Archive", "growth"),
  folder("arch-p", "Archive", "svc"),
  folder("growth", "Growth"),
  folder("platform", "Platform"),
  folder("svc", "Services", "platform"),
]

async function openFilter(scope: GalleryScope = "all") {
  const onScopeChange = vi.fn()
  render(
    <FolderFilter
      folders={folders}
      scope={scope}
      onScopeChange={onScopeChange}
    />,
  )
  fireEvent.click(screen.getByRole("combobox", { name: "Filter by folder" }))
  await screen.findByRole("listbox")
  return onScopeChange
}

const searchField = () =>
  screen.getByRole("combobox", { name: /search folders/i })
// Base UI takes only an event with an inputType as typing.
const search = (value: string) =>
  fireEvent.input(searchField(), {
    target: { value },
    inputType: "insertText",
  })
const options = () =>
  screen
    .queryAllByRole("option")
    .map((option) => option.getAttribute("aria-label"))

test("each folder follows its parent, after All and Unfiled", async () => {
  await openFilter()
  expect(options()).toEqual([
    "All",
    "Unfiled",
    "Growth",
    "Growth / Archive",
    "Platform",
    "Platform / Services",
    "Platform / Services / Archive",
  ])
})

test("search matches the folder's own name, and parents only next to it", async () => {
  await openFilter()

  search("platform")
  expect(options()).toEqual(["Platform"])

  search("archive")
  expect(options()).toEqual([
    "Growth / Archive",
    "Platform / Services / Archive",
  ])
  // Same name twice: the row shows where each one sits
  expect(screen.getByText("Growth")).toBeTruthy()

  search("plat arch")
  expect(options()).toEqual(["Platform / Services / Archive"])

  search("zzz")
  expect(options()).toEqual([])
  expect(screen.getByText("No results")).toBeTruthy()
})

test("Enter picks the first match", async () => {
  const onScopeChange = await openFilter({ folderId: "growth" })
  search("serv")
  await waitFor(() =>
    expect(searchField().getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option").id,
    ),
  )
  fireEvent.keyDown(searchField(), { key: "Enter" })
  expect(onScopeChange).toHaveBeenCalledExactlyOnceWith({ folderId: "svc" })
})

test("Esc and letters on the closed button keep the filter", async () => {
  const onScopeChange = await openFilter({ folderId: "growth" })
  search("serv")
  fireEvent.keyDown(searchField(), { key: "Escape" })
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull())
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "p" })
  expect(onScopeChange).not.toHaveBeenCalled()
})
