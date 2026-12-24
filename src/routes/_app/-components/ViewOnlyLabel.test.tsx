import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, test } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ViewOnlyLabel } from "./ViewOnlyLabel"

afterEach(cleanup)

const REASON = "You can only view this space, but an admin can change that."

function renderLabel() {
  render(
    <TooltipProvider>
      <ViewOnlyLabel />
    </TooltipProvider>,
  )
  return screen.getByRole("button", { name: "View only" })
}

test("explains itself on keyboard focus", async () => {
  const label = renderLabel()
  expect(screen.queryByText(REASON)).toBeNull()
  act(() => label.focus())
  expect(await screen.findByText(REASON)).toBeTruthy()
})

test("explains itself on a tap, which opens no tooltip by default", async () => {
  fireEvent.click(renderLabel())
  expect(await screen.findByText(REASON)).toBeTruthy()
})
