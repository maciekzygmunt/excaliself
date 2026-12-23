import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { expect, test, vi } from "vitest"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { forgetUnheldDeviceDrawing } from "./sync"
import { useOfflineSupport } from "./use-offline-support"

vi.mock("@/features/drawings/server", () => ({
  getDrawings: vi.fn(async () => []),
  getDrawingWithFiles: vi.fn(),
}))
vi.mock("./store", () => ({
  supportsDeviceDrawings: () => true,
  setDeviceAccount: vi.fn(),
  renameDeviceDrawing: vi.fn(),
  listDeviceDrawings: async () => [{ id: "moved", name: "Moved" }],
}))
vi.mock("./sync", () => ({
  useDeviceSync: vi.fn(),
  forgetUnheldDeviceDrawing: vi.fn(async () => {}),
}))

test("a copy still open when its drawing left Private is dropped on a later poll", async () => {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  renderHook(() => useOfflineSupport("ada"), { wrapper })
  await waitFor(() => expect(forgetUnheldDeviceDrawing).toHaveBeenCalledOnce())

  // The list comes back unchanged, so it stays the same array.
  await act(() => client.refetchQueries(drawingsQueryOptions()))
  await waitFor(() =>
    expect(forgetUnheldDeviceDrawing).toHaveBeenCalledTimes(2),
  )
})
