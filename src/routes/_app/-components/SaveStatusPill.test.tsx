import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, test } from "vitest"
import { SaveStatusPill } from "./SaveStatusPill"

afterEach(cleanup)

test("renders nothing when neither saving nor saved", () => {
  const { container } = render(<SaveStatusPill saving={false} saved={false} />)
  expect(container.firstChild).toBeNull()
})

test("appears instantly under prefers-reduced-motion", () => {
  render(<SaveStatusPill saving={true} saved={false} />)
  const pill = screen.getByText("Saving...").parentElement
  expect(pill?.className).toContain("motion-reduce:animate-none")
})

test("swaps Saving/Saved content in place without remounting", () => {
  const { rerender } = render(<SaveStatusPill saving={true} saved={false} />)
  const pill = screen.getByText("Saving...").parentElement
  rerender(<SaveStatusPill saving={false} saved={true} />)
  expect(screen.getByText("Saved").parentElement).toBe(pill)
})

test("keeps saying Not saved while a retry runs", () => {
  render(<SaveStatusPill saving={true} saved={false} notSaved />)
  expect(screen.getByText("Not saved")).toBeTruthy()
  expect(screen.queryByText("Saving...")).toBeNull()
})
