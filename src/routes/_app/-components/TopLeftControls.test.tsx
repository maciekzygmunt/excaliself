import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { TopLeftControls } from "./TopLeftControls"

// Auto-cleanup needs vitest globals, which this repo leaves off.
afterEach(cleanup)

function editTitle(typed: string) {
  const onSubmit = vi.fn()
  render(
    <TopLeftControls
      initialName="Roadmap"
      onToggleSidebar={vi.fn()}
      onSubmit={onSubmit}
    />,
  )
  const input = screen.getByRole<HTMLInputElement>("textbox")
  input.focus()
  fireEvent.change(input, { target: { value: typed } })
  return { input, onSubmit }
}

test("Escape restores the old name and leaves the field without saving", () => {
  const { input, onSubmit } = editTitle("Discard me")
  fireEvent.keyDown(input, { key: "Escape" })

  expect(input.value).toBe("Roadmap")
  expect(document.activeElement).not.toBe(input)
  expect(onSubmit).not.toHaveBeenCalled()
})

test("Enter saves once and leaves the field", () => {
  const { input, onSubmit } = editTitle("Roadmap 2027")
  fireEvent.keyDown(input, { key: "Enter" })

  expect(document.activeElement).not.toBe(input)
  expect(onSubmit.mock.calls).toEqual([["Roadmap 2027"]])
})

test("Enter that confirms IME text keeps editing", () => {
  const { input, onSubmit } = editTitle("路线图")
  fireEvent.keyDown(input, { key: "Enter", isComposing: true })

  expect(document.activeElement).toBe(input)
  expect(onSubmit).not.toHaveBeenCalled()
})
