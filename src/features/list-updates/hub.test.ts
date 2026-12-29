import { afterEach, beforeEach, expect, test, vi } from "vitest"
import {
  createListUpdateHub,
  EDITS_WAIT_MS,
  MAX_WAIT_MS,
  QUIET_MS,
  REPLAY_MS,
} from "./hub"
import {
  DRAWINGS_CHANGED,
  drawingsChanged,
  drawingsEdited,
  FOLDERS_CHANGED,
  LISTS_CHANGED,
  libraryChanged,
  MAX_NAMED_DRAWINGS,
  SPACES_CHANGED,
  TRASH_CHANGED,
} from "./protocol"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const settle = () => vi.advanceTimersByTime(QUIET_MS)

function setup() {
  const hub = createListUpdateHub()
  const join = (userId: string, tabId: string | null = null) => {
    const notify = vi.fn()
    const close = vi.fn()
    const leave = hub.add({
      userId,
      sessionId: `${userId}-session`,
      tabId,
      notify,
      close,
    })
    return { notify, close, leave }
  }
  return { hub, join }
}

test("a change reaches every open tab, and a closed one hears nothing", () => {
  const { hub, join } = setup()
  const ada = join("ada")
  const bob = join("bob")

  hub.notify(LISTS_CHANGED)
  settle()
  ada.leave()
  hub.notify(LISTS_CHANGED)
  settle()

  expect(ada.notify).toHaveBeenCalledOnce()
  expect(bob.notify).toHaveBeenCalledTimes(2)
})

test("a member's own change reaches all their tabs and no teammate's", () => {
  const { hub, join } = setup()
  const tabs = [join("ada"), join("ada")]
  const bob = join("bob")

  hub.notify(LISTS_CHANGED, { to: ["ada"] })
  settle()

  for (const tab of tabs) expect(tab.notify).toHaveBeenCalledOnce()
  expect(bob.notify).not.toHaveBeenCalled()
})

test("a permission change stays private on replay, but a rename reaches everyone", () => {
  const { hub, join } = setup()
  const tabs = [join("ada"), join("ada")]
  const bob = join("bob")
  hub.notify(SPACES_CHANGED, { to: ["ada"] })
  settle()

  for (const tab of [...tabs, join("ada")]) {
    expect(tab.notify.mock.calls).toEqual([[SPACES_CHANGED]])
    tab.notify.mockClear()
  }
  expect(bob.notify).not.toHaveBeenCalled()
  expect(join("bob").notify).not.toHaveBeenCalled()

  hub.notify(SPACES_CHANGED)
  hub.notify(SPACES_CHANGED, { to: ["ada"] })
  settle()
  for (const tab of [...tabs, bob, join("ada"), join("bob")])
    expect(tab.notify.mock.calls).toEqual([[SPACES_CHANGED]])
})

test("the tab that made a change is skipped, but still hears a teammate's", () => {
  const { hub, join } = setup()
  const mine = join("ada", "tab-1")
  const other = join("ada", "tab-2")

  hub.notify(LISTS_CHANGED, { exceptTab: "tab-1" })
  settle()
  expect(mine.notify).not.toHaveBeenCalled()
  expect(other.notify).toHaveBeenCalledOnce()

  hub.notify(LISTS_CHANGED, { exceptTab: "tab-1" })
  hub.notify(LISTS_CHANGED, { exceptTab: "tab-9" })
  settle()
  expect(mine.notify).toHaveBeenCalledOnce()
  expect(other.notify).toHaveBeenCalledTimes(2)
})

test("a burst is one frame of each kind, with the newest library version", () => {
  const { hub, join } = setup()
  const ada = join("ada")

  for (let i = 1; i <= 20; i++) {
    hub.notify(LISTS_CHANGED)
    hub.notify(LISTS_CHANGED, { to: ["ada"] })
    hub.notify(libraryChanged(i))
  }
  hub.notify(TRASH_CHANGED)
  settle()

  expect(ada.notify.mock.calls.flat().sort()).toEqual([
    LISTS_CHANGED,
    libraryChanged(20),
    TRASH_CHANGED,
  ])
})

test("only tabs hearing the full change skip the drawing frame, including on replay", () => {
  const { hub, join } = setup()
  const ada = join("ada")
  const bob = join("bob")
  hub.notify(DRAWINGS_CHANGED)
  hub.notify(LISTS_CHANGED, { to: ["ada"] })
  settle()

  for (const tab of [ada, join("ada")])
    expect(tab.notify.mock.calls).toEqual([[LISTS_CHANGED]])
  for (const tab of [bob, join("bob")])
    expect(tab.notify.mock.calls).toEqual([[DRAWINGS_CHANGED]])
})

test("a tab hears one frame naming only its own drawings, also on replay", () => {
  const { hub, join } = setup()
  const ada = join("ada")
  const bob = join("bob")
  hub.notify(drawingsChanged(["team"]), { to: ["ada", "bob"] })
  hub.notify(drawingsChanged(["adas", "team"]), { to: ["ada"] })
  hub.notify(FOLDERS_CHANGED)
  settle()

  for (const tab of [ada, join("ada")])
    expect(tab.notify.mock.calls).toEqual([
      [FOLDERS_CHANGED],
      [drawingsChanged(["team", "adas"])],
    ])
  for (const tab of [bob, join("bob")])
    expect(tab.notify.mock.calls).toEqual([
      [FOLDERS_CHANGED],
      [drawingsChanged(["team"])],
    ])
})

test("a whole-list change covers named drawings, and too many of them become one", () => {
  const { hub, join } = setup()
  const ada = join("ada")
  hub.notify(drawingsChanged(["d1"]))
  hub.notify(FOLDERS_CHANGED)
  hub.notify(LISTS_CHANGED)
  settle()
  for (let i = 0; i <= MAX_NAMED_DRAWINGS; i++)
    hub.notify(drawingsChanged([`d${i}`]))
  settle()
  expect(ada.notify.mock.calls).toEqual([[LISTS_CHANGED], [DRAWINGS_CHANGED]])
})

test("scene saves go out together, each drawing once, and don't hold up a change", () => {
  const { hub, join } = setup()
  const ada = join("ada")
  const bob = join("bob")
  for (let waited = 0; waited < EDITS_WAIT_MS; waited += 1000) {
    hub.notify(drawingsEdited(["d1"]), { to: ["ada", "bob"] })
    hub.notify(drawingsEdited(["adas"]), { to: ["ada"] })
    if (waited === 0) hub.notify(drawingsChanged(["d2"]))
    vi.advanceTimersByTime(1000)
  }
  expect(ada.notify.mock.calls).toEqual([
    [drawingsChanged(["d2"])],
    [drawingsEdited(["d1", "adas"])],
  ])
  expect(bob.notify.mock.calls).toEqual([
    [drawingsChanged(["d2"])],
    [drawingsEdited(["d1"])],
  ])
})

test("a burst that never pauses still gets through", () => {
  const { hub, join } = setup()
  const ada = join("ada")
  for (let waited = 0; waited < MAX_WAIT_MS; waited += QUIET_MS / 2) {
    hub.notify(LISTS_CHANGED)
    vi.advanceTimersByTime(QUIET_MS / 2)
  }
  expect(ada.notify).toHaveBeenCalledOnce()
})

test("a new tab hears what changed just before it joined, if it is for them", () => {
  const { hub, join } = setup()
  hub.notify(LISTS_CHANGED, { to: ["ada"] })
  hub.notify(TRASH_CHANGED)
  settle()

  expect(join("ada").notify.mock.calls).toEqual([
    [LISTS_CHANGED],
    [TRASH_CHANGED],
  ])
  expect(join("bob").notify.mock.calls).toEqual([[TRASH_CHANGED]])

  vi.advanceTimersByTime(REPLAY_MS + 1)
  expect(join("ada").notify).not.toHaveBeenCalled()
})

test("a tab that joins after closeAll is hung up at once", () => {
  const { hub, join } = setup()
  hub.closeAll()
  expect(join("ada").close).toHaveBeenCalledOnce()
})

test("a tab whose session ended is hung up and hears nothing more", () => {
  const { hub, join } = setup()
  const ada = join("ada")
  const bob = join("bob")
  hub.notify(LISTS_CHANGED)
  hub.hangUp(({ sessionId }) => sessionId === "ada-session")
  settle()
  expect(ada.close).toHaveBeenCalledOnce()
  expect(ada.notify).not.toHaveBeenCalled()
  expect(bob.close).not.toHaveBeenCalled()
  expect(bob.notify).toHaveBeenCalledOnce()
})
