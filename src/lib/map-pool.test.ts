import { expect, test } from "vitest"
import { mapPool } from "./map-pool"

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test("results keep the items' order, and no more than the limit run at once", async () => {
  let running = 0
  let most = 0
  const results = await mapPool([5, 1, 3, 2, 4], 2, async (item) => {
    most = Math.max(most, ++running)
    for (let i = 0; i < item; i++) await tick()
    running--
    return item * 10
  })

  expect(results).toEqual([50, 10, 30, 20, 40])
  expect(most).toBe(2)
})

test("a failure rejects and starts nothing more", async () => {
  const started: number[] = []
  await expect(
    mapPool([1, 2, 3, 4, 5], 2, async (item) => {
      started.push(item)
      await tick()
      if (item === 1) throw new Error("broken")
      await tick()
    }),
  ).rejects.toThrow("broken")
  for (let i = 0; i < 5; i++) await tick()

  expect(started).toEqual([1, 2])
})
