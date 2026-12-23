import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, test } from "vitest"
import { FooterRightPortal } from "./excalidraw-portal"

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

/** Excalidraw's container, which is there before its UI. */
function mountExcalidraw() {
  const root = document.createElement("div")
  root.className = "excalidraw excalidraw-container"
  document.body.append(root)
  return root
}

/** A fresh copy of its UI, as a layout switch makes. */
function mountUi(root: HTMLElement) {
  root.innerHTML = `<div class="layer-ui__wrapper__footer-right"></div>`
}

const renderPortal = () =>
  render(
    <FooterRightPortal>
      <span>Saved</span>
    </FooterRightPortal>,
  )

test("the portal renders once Excalidraw mounts its footer", async () => {
  const root = mountExcalidraw()
  renderPortal()
  expect(screen.queryByText("Saved")).toBeNull()

  mountUi(root)

  await waitFor(() =>
    expect(
      screen.getByText("Saved").closest(".layer-ui__wrapper__footer-right"),
    ).not.toBeNull(),
  )
})

test("the portal follows Excalidraw when it re-creates its UI", async () => {
  const root = mountExcalidraw()
  mountUi(root)
  renderPortal()
  await waitFor(() => expect(screen.getByText("Saved").isConnected).toBe(true))

  mountUi(root)

  await waitFor(() => expect(root.textContent).toBe("Saved"))
})
