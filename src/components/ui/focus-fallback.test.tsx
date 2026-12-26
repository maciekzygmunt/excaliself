import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { afterEach, expect, test } from "vitest"
import { DangerConfirmDialog } from "@/components/danger-confirm-dialog"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

// Auto-cleanup needs vitest globals, which this repo leaves off.
afterEach(cleanup)

test("deleting the row a dialog was opened from moves focus to the page", async () => {
  function Page() {
    const [deleted, setDeleted] = useState(false)
    return (
      <main>
        {!deleted && (
          <DangerConfirmDialog
            trigger={<button type="button">Delete row</button>}
            title="Delete?"
            description="For good."
            confirmLabel="Confirm"
            pendingLabel="Deleting"
            onConfirm={async () => setDeleted(true)}
          />
        )}
      </main>
    )
  }
  render(<Page />)
  const trigger = screen.getByRole("button", { name: "Delete row" })
  trigger.focus()
  trigger.click()
  const confirm = await screen.findByRole("button", { name: "Confirm" })
  confirm.focus()
  confirm.click()

  await waitFor(() =>
    expect(document.activeElement).toBe(document.querySelector("main")),
  )
})

test("removing a row from its menu inside a dialog keeps focus in the dialog", async () => {
  function Page() {
    const [removed, setRemoved] = useState(false)
    return (
      <main>
        <Dialog open>
          <DialogContent showCloseButton={false}>
            <DialogTitle>Members</DialogTitle>
            {!removed && (
              <DropdownMenu>
                <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onClick={() => setRemoved(true)}>
                    Remove
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </DialogContent>
        </Dialog>
      </main>
    )
  }
  render(<Page />)
  const trigger = screen.getByRole("button", { name: "Actions" })
  trigger.focus()
  trigger.click()
  const remove = await screen.findByRole("menuitem", { name: "Remove" })
  remove.focus()
  remove.click()

  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("dialog")),
  )
})
