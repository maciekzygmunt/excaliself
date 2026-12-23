import { expect, test } from "vitest"
import { createLimit } from "./concurrency"

test("never runs more than its limit, and a failure frees the slot", async () => {
  const limit = createLimit(2)
  let running = 0
  let most = 0
  const task = (fail: boolean) =>
    limit(async () => {
      most = Math.max(most, ++running)
      await new Promise((resolve) => setTimeout(resolve, 1))
      running--
      if (fail) throw new Error("failed")
      return "done"
    })

  const results = await Promise.allSettled(
    Array.from({ length: 7 }, (_, i) => task(i % 3 === 0)),
  )

  expect(most).toBe(2)
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(4)
  expect(await limit(async () => "later")).toBe("later")
})
