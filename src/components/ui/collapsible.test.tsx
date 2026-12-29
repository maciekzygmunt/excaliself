import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, test } from "vitest"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./collapsible"

afterEach(cleanup)

test("reduced motion disables the collapse transition", () => {
  const { container } = render(
    <Collapsible open>
      <CollapsibleTrigger>Toggle</CollapsibleTrigger>
      <CollapsibleContent>children</CollapsibleContent>
    </Collapsible>,
  )
  const content = container.querySelector('[data-slot="collapsible-content"]')
  expect(content?.classList).toContain("motion-reduce:transition-none")
})
