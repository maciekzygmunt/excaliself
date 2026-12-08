// The space the sidebar shows (spec: Sidebar). On Home and All drawings the
// `space` param is the truth and switching rewrites it; elsewhere the open
// Drawing or folder sets it. Home without a param opens this device's
// last-used space. The switch has two sides: Private, and one shared space
// at a time (`sharedSpace`), picked from the member's shared spaces.

import { useQuery } from "@tanstack/react-query"
import { useLocation, useNavigate } from "@tanstack/react-router"
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react"
import { useSharedSpaces } from "@/components/space-label"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { PRIVATE_SPACE, type Space } from "@/features/spaces/space-ids"

const LAST_SPACE_KEY = "excaliself:last-space"

// localStorage can throw (privacy modes); then nothing is remembered.
function readLastSpace() {
  try {
    return window.localStorage.getItem(LAST_SPACE_KEY)
  } catch {
    return null
  }
}
function writeLastSpace(space: Space) {
  try {
    window.localStorage.setItem(LAST_SPACE_KEY, space)
  } catch {}
}

type ActiveSpaceValue = {
  /** Null without shared spaces: one space, no switch. */
  activeSpace: Space | null
  /** The shared side of the switch; null without shared spaces. */
  sharedSpace: string | null
  setActiveSpace: (space: Space) => void
}

// Without the provider (component tests) there are no shared spaces.
const ActiveSpaceContext = createContext<ActiveSpaceValue>({
  activeSpace: null,
  sharedSpace: null,
  setActiveSpace: () => {},
})

export function ActiveSpaceProvider({ children }: { children: ReactNode }) {
  const sharedSpaces = useSharedSpaces()
  const enabled = sharedSpaces.length > 0
  const { data: drawings = [] } = useQuery(drawingsQueryOptions())
  const { data: folders = [] } = useQuery(foldersQueryOptions())
  const navigate = useNavigate()
  // Path and search from one location: mid-navigation, matchRoute still
  // sees the old path while useSearch already has the new search.
  const { pathname, search } = useLocation()
  const param = search.space
  const [, section, id] = pathname.split("/")

  const onHome = section === "draw" && !id
  const onBrowse = onHome || section === "drawings"
  const openDrawing = section === "draw" && id ? id : null
  const openFolder = section === "folder" && id ? id : null
  const openId = openDrawing ?? openFolder
  const openSpace = openDrawing
    ? drawings.find((d) => d.id === openDrawing)?.space
    : openFolder
      ? folders.find((f) => f.id === openFolder)?.space
      : undefined
  const browseSpace = onBrowse ? (param ?? PRIVATE_SPACE) : undefined

  const decided = browseSpace ?? openSpace
  const [chosen, setChosen] = useState<Space>(() => decided ?? PRIVATE_SPACE)
  // Arriving somewhere decides; a switch made there holds until the next
  // arrival (or the open item moving to Team).
  // biome-ignore lint/correctness/useExhaustiveDependencies: openId marks an arrival
  useEffect(() => {
    if (decided) setChosen(decided)
  }, [decided, openId])

  const isMemberSpace = (space: string | null) =>
    sharedSpaces.some((shared) => shared.id === space)
  // A space the member left falls back to Private.
  const current = browseSpace ?? chosen
  const activeSpace = enabled
    ? isMemberSpace(current)
      ? current
      : PRIVATE_SPACE
    : null

  // The shared side keeps the last shared space shown, else the first one.
  const [lastShared, setLastShared] = useState<string | null>(null)
  useEffect(() => {
    if (activeSpace && activeSpace !== PRIVATE_SPACE) setLastShared(activeSpace)
  }, [activeSpace])
  const sharedSpace = !enabled
    ? null
    : activeSpace !== PRIVATE_SPACE
      ? activeSpace
      : isMemberSpace(lastShared)
        ? lastShared
        : (sharedSpaces[0]?.id ?? null)

  const bareHome = onHome && param === undefined
  // biome-ignore lint/correctness/useExhaustiveDependencies: isMemberSpace reads sharedSpaces
  useEffect(() => {
    if (!enabled || !bareHome) return
    const last = readLastSpace()
    if (last && last !== PRIVATE_SPACE && isMemberSpace(last))
      navigate({ to: "/draw", search: { space: last }, replace: true })
  }, [enabled, bareHome, navigate, sharedSpaces])
  useEffect(() => {
    // A bare Home is about to take the remembered space; don't overwrite it.
    if (activeSpace && !bareHome) writeLastSpace(activeSpace)
  }, [activeSpace, bareHome])

  const setActiveSpace = useCallback(
    (space: Space) => {
      setChosen(space)
      // Replace, so swipes and spring-loads don't pile up history entries.
      if (onHome) navigate({ to: "/draw", search: { space }, replace: true })
      else if (onBrowse)
        navigate({
          to: "/drawings",
          search: (prev) => ({ ...prev, space }),
          replace: true,
        })
    },
    [onHome, onBrowse, navigate],
  )

  const value = useMemo(
    () => ({ activeSpace, sharedSpace, setActiveSpace }),
    [activeSpace, sharedSpace, setActiveSpace],
  )
  return (
    <ActiveSpaceContext.Provider value={value}>
      {children}
    </ActiveSpaceContext.Provider>
  )
}

export function useActiveSpace() {
  return useContext(ActiveSpaceContext)
}
