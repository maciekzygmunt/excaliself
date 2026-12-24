import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, test } from "vitest"
import { ReconnectingIndicator } from "./reconnecting-indicator"

afterEach(cleanup)

test("a connected room shows nothing at all", () => {
  const { container } = render(
    <ReconnectingIndicator status="connected" unsaved={false} />,
  )
  expect(container.firstChild).toBeNull()
})

test("the first dial shows nothing either — the page has its own loader", () => {
  const { container } = render(
    <ReconnectingIndicator status="connecting" unsaved={false} />,
  )
  expect(container.firstChild).toBeNull()
})

test("a dropped connection says so, quietly", () => {
  render(<ReconnectingIndicator status="reconnecting" unsaved={false} />)

  const indicator = screen.getByRole("status")
  expect(indicator.textContent).toBe("Reconnecting…")
  // No button: the reconnect is automatic and indefinite.
  expect(screen.queryByRole("button")).toBeNull()
})

test.each([
  ["reconnecting", "Reconnecting… · Not saved yet"],
  // Still open, but the Room doesn't answer.
  ["connected", "Not saved"],
] as const)("unsaved edits show while %s", (status, text) => {
  render(<ReconnectingIndicator status={status} unsaved />)
  expect(screen.getByRole("status").textContent).toBe(text)
})
