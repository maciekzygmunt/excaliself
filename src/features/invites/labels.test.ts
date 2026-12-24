import { expect, test } from "vitest"
import { parseInviteLabels } from "./labels"

test("a pasted list drops blank lines, repeats and stray spaces, and keeps its order", () => {
  expect(
    parseInviteLabels(
      "  Zofia  Kowalska\r\n\r\nanna@acme.test\n \t \nZOFIA KOWALSKA\nBen\tBerg\n",
    ),
  ).toEqual(["Zofia Kowalska", "anna@acme.test", "Ben Berg"])
  expect(parseInviteLabels(" \n ")).toEqual([])
})
