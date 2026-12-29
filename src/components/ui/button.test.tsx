import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, test } from "vitest"
import { Button } from "./button"

afterEach(cleanup)

test("disabled buttons block pointer interaction, so pointer presses give no feedback", () => {
  const { getByRole } = render(<Button disabled>Save</Button>)
  const button = getByRole("button", { name: "Save" })
  expect(button.className).toContain("disabled:pointer-events-none")
})
