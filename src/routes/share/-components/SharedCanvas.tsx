import {
  Excalidraw,
  MainMenu,
  useEditorInterface,
} from "@excalidraw/excalidraw"
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types"
import { useNavigate } from "@tanstack/react-router"
import { LogInIcon } from "lucide-react"
import { useCallback, useMemo, useState } from "react"
import { FooterRightPortal } from "@/components/excalidraw-portal"
import { useFollowStatusFrame } from "@/components/follow-status-frame"
import { MenuParticipants } from "@/components/menu-participants"
import { PresenceAvatars } from "@/components/presence-avatars"
import {
  PhoneReconnecting,
  ReconnectingIndicator,
} from "@/components/reconnecting-indicator"
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog"
import { IMAGE_OPTIONS } from "@/features/collab/browser-image-cap"
import {
  getOrCreateGuestName,
  rememberGuestName,
} from "@/features/collab/guest-identity"
import { roomPathForToken } from "@/features/collab/room-url"
import { useRoom } from "@/features/collab/use-room"
import { useRoomNotices } from "@/features/collab/use-room-notices"
import { buildInitialSceneData } from "@/features/drawings/scene"
import { useDrawingViewport } from "@/features/drawings/use-drawing-viewport"
import { useEmbeds } from "@/features/embeds/use-embeds"
import type { SharePermission } from "@/features/shares/access"
import { useBlockClearCanvasShortcut } from "@/hooks/use-block-clear-canvas-shortcut"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"
import { GuestAttribution } from "./GuestAttribution"
import { GuestNamePill } from "./GuestNamePill"
import { GuestTitle } from "./GuestTitle"

import "@excalidraw/excalidraw/index.css"

// Excalidraw's top row doesn't shrink, so what doesn't fit moves to the menu.
// `!` beats Excalidraw's later-loaded `.dropdown-menu-item { display: flex }`.
const NAME_PILL_CLASS = "@max-[86rem]/canvas:hidden"
const NAME_MENU_ROW_CLASS = "@min-[86rem]/canvas:hidden!"
const PRESENCE_CLASS = "@max-[72rem]/canvas:hidden"
const PRESENCE_MENU_ROW_CLASS = "@min-[72rem]/canvas:hidden!"
// On a phone, view mode shows a button to leave it, which a viewer can't do.
const VIEW_ONLY_CLASS = "[&_button.disable-view-mode]:hidden!"

const UI_OPTIONS: ExcalidrawProps["UIOptions"] = {
  canvasActions: {
    loadScene: false,
    saveToActiveFile: false,
    toggleTheme: false,
    clearCanvas: false,
  },
}

type Props = {
  drawing: { id: string; name: string; data: string }
  /** The images the server holds; the canvas fetches their bytes. */
  storedFileIds: string[]
  token: string
  /** The link's permission at load; the Room's answer replaces it. */
  permission: SharePermission
  onRoomFull: () => void
  onLinkDead: () => void
  onSceneUnreadable: () => void
}

export function SharedCanvas({
  drawing,
  storedFileIds,
  token,
  permission,
  onRoomFull,
  onLinkDead,
  onSceneUnreadable,
}: Props) {
  // Read once: the Room owns the scene from here on.
  const [initialData] = useState(
    () => buildInitialSceneData({ data: drawing.data }).initialData,
  )
  const { getInitialData, initialState, observeViewport } = useDrawingViewport(
    drawing.id,
    initialData,
  )
  const [excalidrawAPI, setExcalidrawAPI] =
    useState<ExcalidrawImperativeAPI | null>(null)

  // Members send it too; the server uses their session name instead.
  const [name, setName] = useState(getOrCreateGuestName)

  const roomPath = roomPathForToken(token)
  const room = useRoom({
    room: roomPath,
    source: roomPath,
    name,
    excalidrawAPI,
    onRoomFull,
    onLinkDead,
    onSceneUnreadable,
    storedFileIds,
  })
  const followStatusFrame = useFollowStatusFrame(room)
  const roomChange = room.onChange
  const following = room.userToFollow !== null
  const handleSceneChange = useCallback<
    NonNullable<ExcalidrawProps["onChange"]>
  >(
    (elements, appState, files) => {
      observeViewport(appState, following)
      roomChange(elements, appState, files)
    },
    [observeViewport, roomChange, following],
  )
  // A reset would wipe the drawing for everyone in the room.
  useBlockClearCanvasShortcut()

  const handleNameChange = useCallback((next: string) => {
    const remembered = rememberGuestName(next)
    if (remembered) setName(remembered)
  }, [])

  // Assume guest until the room answers, so a socket that never opens still
  // leaves a working name pill.
  const isGuest = room.self?.isGuest ?? true
  // Guests show the local name so the server's stand-in pseudonym never flashes.
  const shownName = isGuest ? name : (room.self?.name ?? name)
  const canEdit = room.canEdit ?? permission === "edit"
  const canDraw = canEdit && !room.shutOut
  const navigate = useNavigate()
  useRoomNotices(room, () => {
    // The page checks the link again, and shows the sign-in form in place. A
    // link that still opens without a session has no such form.
    if (!room.lostSession) return onLinkDead()
    void navigate({
      to: "/login",
      search: { redirect: `/share/${token}` },
      // The notice said that unsaved edits are lost.
      ignoreBlocker: true,
    })
  })
  const embeds = useEmbeds(excalidrawAPI, !canDraw)
  const embedsMenu = embeds.menu
  const connectionStatus = room.connectionStatus
  const unsaved = canEdit && room.unsaved
  const guestColor = room.self?.color ?? null

  // Excalidraw skips a render only when every prop is the one it had, its
  // children too.
  const renderTopLeftUI = useCallback(
    () => <GuestTitle name={drawing.name} className="hidden lg:flex" />,
    [drawing.name],
  )
  const renderTopRightUI = useCallback(
    // On a phone this row has no room, so it all moves to the menu.
    (isMobile: boolean) =>
      isMobile ? null : (
        <>
          <PresenceAvatars room={room} className={PRESENCE_CLASS} />
          <GuestNamePill
            name={shownName}
            color={guestColor}
            editable={isGuest}
            onNameChange={handleNameChange}
            className={NAME_PILL_CLASS}
          />
        </>
      ),
    [room, shownName, guestColor, isGuest, handleNameChange],
  )
  const canvasChildren = useMemo(
    () => (
      <>
        {/* A custom menu replaces the default, so its items are restated. */}
        <MainMenu>
          {/* Stands in for the top-left title where that one is hidden. */}
          <div className="lg:hidden">
            <GuestTitle name={drawing.name} className="px-2 py-2" />
            <MainMenu.Separator />
          </div>
          <MenuParticipants room={room} className={PRESENCE_MENU_ROW_CLASS} />
          <div className={NAME_MENU_ROW_CLASS}>
            <GuestNamePill
              name={shownName}
              color={guestColor}
              editable={isGuest}
              onNameChange={handleNameChange}
              className="h-9 w-full max-w-none pointer-coarse:h-11 bg-transparent px-2 shadow-none"
            />
            <MainMenu.Separator />
          </div>
          {isGuest && <MenuSignIn token={token} />}
          {embedsMenu}
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.Separator />
          <MainMenu.Group title={m.guest_excalidraw_links()}>
            <MainMenu.DefaultItems.Socials />
          </MainMenu.Group>
        </MainMenu>
        <PhoneReconnecting status={connectionStatus} unsaved={unsaved} />
        <FooterRightPortal>
          <ReconnectingIndicator
            status={connectionStatus}
            unsaved={unsaved}
            className="order-first mr-3 h-auto self-stretch"
          />
          <GuestAttribution token={token} showSignIn={isGuest} />
        </FooterRightPortal>
      </>
    ),
    [
      drawing.name,
      room,
      connectionStatus,
      unsaved,
      shownName,
      guestColor,
      isGuest,
      handleNameChange,
      token,
      embedsMenu,
    ],
  )

  return (
    <div
      ref={embeds.canvasRef}
      className={cn(
        "@container/canvas relative isolate h-dvh w-full",
        !canDraw && VIEW_ONLY_CLASS,
      )}
    >
      <Excalidraw
        {...embeds.props}
        imageOptions={IMAGE_OPTIONS}
        initialData={getInitialData}
        initialState={initialState}
        onExcalidrawAPI={setExcalidrawAPI}
        theme="light"
        // Undefined, not false, keeps Excalidraw's own view-mode toggle.
        viewModeEnabled={canDraw ? undefined : true}
        langCode={getLocale()}
        onChange={handleSceneChange}
        // "Save to file" waits for images still loading.
        onExport={room.imagesLoaded}
        onPointerUpdate={room.onPointerUpdate}
        onScrollChange={room.onScrollChange}
        userToFollow={room.userToFollow}
        viewportStatusFrame={followStatusFrame}
        renderTopLeftUI={renderTopLeftUI}
        renderTopRightUI={renderTopRightUI}
        UIOptions={UI_OPTIONS}
      >
        {canvasChildren}
      </Excalidraw>
      {embeds.controls}
      <UnsavedChangesDialog isUnsaved={room.isUnsaved} save={room.flushScene} />
    </div>
  )
}

// The mobile layout drops the footer and its Sign in link, so it moves here.
function MenuSignIn({ token }: { token: string }) {
  const navigate = useNavigate()
  if (useEditorInterface().formFactor !== "phone") return null
  return (
    <MainMenu.Item
      icon={<LogInIcon className="h-4 w-4" />}
      onSelect={() =>
        navigate({ to: "/login", search: { redirect: `/share/${token}` } })
      }
    >
      {m.guest_sign_in()}
    </MainMenu.Item>
  )
}

export default SharedCanvas
