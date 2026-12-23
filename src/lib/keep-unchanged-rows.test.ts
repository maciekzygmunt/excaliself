import { expect, test } from "vitest"
import { keepUnchangedRows } from "./keep-unchanged-rows"

const row = (id: string, minute: number, creator = "Ada") => ({
  id,
  updatedAt: new Date(2026, 0, 1, 0, minute),
  creator: { name: creator },
})

test("an unchanged refetch keeps the list itself", () => {
  const list = [row("a", 1), row("b", 2)]
  expect(keepUnchangedRows(list, [row("a", 1), row("b", 2)])).toBe(list)
})

test("changed, added and moved rows leave the others' identity alone", () => {
  const [a, b, c] = [row("a", 1), row("b", 2), row("c", 3)]
  const next = [row("new", 9), row("c", 3), row("a", 5), row("b", 2, "Grace")]

  const result = keepUnchangedRows([a, b, c], next) as typeof next
  expect(result).toEqual(next)
  expect(result[1]).toBe(c)
  expect(result[2]).not.toBe(a)
  expect(result[3]).not.toBe(b)
})

test("a removed row makes a new list of the old rows", () => {
  const [a, b] = [row("a", 1), row("b", 2)]
  const result = keepUnchangedRows([a, b], [row("a", 1)]) as unknown[]
  expect(result).toHaveLength(1)
  expect(result[0]).toBe(a)
})
