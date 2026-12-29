import {
  Excalidraw,
  MainMenu,
  useExcalidrawStateValue,
} from "@excalidraw/excalidraw"
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawProps,
} from "@excalidraw/excalidraw/types"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  MessageSquareIcon,
  PanelLeftIcon,
  Share2Icon,
  Users,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { FooterRightPortal } from "@/components/excalidraw-portal"
import { useFollowStatusFrame } from "@/components/follow-status-frame"
import { MenuParticipants } from "@/components/menu-participants"
import { PresenceAvatars } from "@/components/presence-avatars"
import {
  PhoneReconnecting,
  ReconnectingIndicator,
} from "@/components/reconnecting-indicator"
import { useCanEditSpace, useMoveLabel } from "@/components/space-label"
import { Button } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog"
import { currentUserQueryOptions } from "@/features/account/queries"
import { IMAGE_OPTIONS } from "@/features/collab/browser-image-cap"
import { useRefreshLiveOnRoster } from "@/features/collab/queries"
import {
  roomPathForDrawing,
  roomPathForToken,
} from "@/features/collab/room-url"
import { useRoom } from "@/features/collab/use-room"
import {
  markImageStatus,
  toastImageCapFull,
  toastImageTooLarge,
} from "@/features/collab/use-room-files"
import { useRoomNotices } from "@/features/collab/use-room-notices"
import { useRenameDrawing } from "@/features/drawings/mutations"
import {
  drawingQueryOptions,
  drawingsQueryOptions,
} from "@/features/drawings/queries"
import {
  buildScenePayload,
  getScenePayloadSignature,
  type SceneData,
  type ScenePayload,
  selectOversizedImages,
  useDrawingScene,
  useKnownStoredIds,
  useReloadSceneAfterRoom,
  useSaveScenePayload,
} from "@/features/drawings/scene"
import { useDrawingViewport } from "@/features/drawings/use-drawing-viewport"
import { useEmbeds } from "@/features/embeds/use-embeds"
import { useTeamLibrary } from "@/features/library/use-team-library"
import { supportsDeviceDrawings } from "@/features/offline/store"
import { forgetDeviceDrawingWhenFree } from "@/features/offline/sync"
import { useDeviceCopy } from "@/features/offline/use-device-copy"
import { drawingShareQueryOptions } from "@/features/shares/queries"
import { isSharedSpace, PRIVATE_SPACE } from "@/features/spaces/space-ids"
import { useAutoSave } from "@/hooks/use-auto-save"
import { useDelayedVisible } from "@/hooks/use-delayed-visible"
import { useOnline } from "@/hooks/use-online"
import { useOpenedOnce } from "@/hooks/use-opened-once"
import { useCanvasTheme } from "@/hooks/use-theme"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"
import { CommentsButton, UnreadBadge } from "./comments/CommentsButton"
import { COMMENT_TOOL, CommentsLayer } from "./comments/CommentsLayer"
import { DrawingEditCard } from "./DrawingEditCard"
import { DrawingPaletteContext } from "./DrawingPaletteContext"
import { useMoveToSpaceDialog } from "./MoveToSpaceDialog"
import { PhoneBar } from "./PhoneBar"
import { LayoutOnly, PhoneMenuItems } from "./PhoneMenuItems"
import { AutoSaveStatusPill } from "./SaveStatusPill"
import { ShareDialog } from "./ShareDialog"
import { TopLeftControls } from "./TopLeftControls"
import { ViewOnlyLabel } from "./ViewOnlyLabel"

import "@excalidraw/excalidraw/index.css"

const UI_OPTIONS: ExcalidrawProps["UIOptions"] = {
  canvasActions: {
    loadScene: false,
    saveToActiveFile: false,
    toggleTheme: false,
  },
}

const SharingDot = () => (
  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
)

// Breakpoints key off the canvas container, not the viewport (the sidebar eats
// 240px). ≥72rem labeled, 64–72rem icon-only, <64rem Share moves to the menu.
// Excalidraw's phone layout has the PhoneBar instead.
const SHARE_BUTTON_CLASS =
  "gap-1.5 @max-5xl/canvas:hidden @max-6xl/canvas:px-2.5"
const SHARE_LABEL_CLASS = "@max-6xl/canvas:hidden"
// `!` beats Excalidraw's later-loaded `.dropdown-menu-item { display: flex }`.
const SHARE_MENU_ITEM_CLASS = "@5xl/canvas:hidden!"
const PRESENCE_CLASS = "@max-[77rem]/canvas:hidden"
const PRESENCE_MENU_ROW_CLASS = "@min-[77rem]/canvas:hidden!"
// On a phone, view mode shows a button to leave it, which a read-only canvas
// can't do.
const READ_ONLY_CLASS = "[&_button.disable-view-mode]:hidden!"

/**
 * A new image or a lot of new content can take minutes to upload, or be refused
 * as too big, so the edits made before it are saved first.
 */
const isSmallChange = (first: ScenePayload, next: ScenePayload) =>
  next.data.length - first.data.length < 100_000 &&
  next.fileIds.every((fileId) => first.fileIds.includes(fileId))

// `useRoom` needs a stable reference.
const NO_FILE_IDS: readonly string[] = []

type Props = {
  drawingId: string
  /**
   * Trashed drawings (spec §5.11): Excalidraw view mode, no autosave wiring,
   * no rename. The server refuses writes to trashed drawings regardless —
   * this keeps the client from even trying. The parent remounts the canvas
   * when the flag flips, so it can be treated as fixed for a mount.
   */
  readOnly?: boolean
  /** The Room ended for good; `trashedBy` names the member who trashed it. */
  onLinkDead?: (trashedBy: string | null) => void
}

export function DrawingCanvas({
  drawingId,
  readOnly = false,
  onLinkDead,
}: Props) {
  const { toggleSidebar } = useSidebar()
  const canvasTheme = useCanvasTheme()

  const { drawing, initialData, isDataCorrupt, setDataCorrupt } =
    useDrawingScene(drawingId)
  const { getInitialData, initialState, observeViewport } = useDrawingViewport(
    drawingId,
    initialData,
  )
  const storedFileIds = drawing?.storedFileIds ?? NO_FILE_IDS
  const knownStoredIds = useKnownStoredIds(initialData?.elements, storedFileIds)
  const renameMutation = useRenameDrawing()
  const [excalidrawAPI, setExcalidrawAPI] =
    useState<ExcalidrawImperativeAPI | null>(null)
  // Private drawings too: the library is the team's, not the space's.
  const { data: inTeam = false } = useQuery({
    ...currentUserQueryOptions(),
    select: (user) => user.inTeam,
  })
  const handleLibraryChange = useTeamLibrary(excalidrawAPI, inTeam)

  // Flagged `error` as a room does, so autosave stops sending them.
  const handleImagesOverCap = useCallback(
    (fileIds: string[]) => {
      if (!excalidrawAPI) return
      for (const fileId of fileIds)
        markImageStatus(excalidrawAPI, fileId, "error")
      toastImageCapFull()
    },
    [excalidrawAPI],
  )
  const handleImagesEvicted = useCallback(
    (files: BinaryFileData[]) => excalidrawAPI?.addFiles(files),
    [excalidrawAPI],
  )
  const saveScenePayload = useSaveScenePayload(
    drawingId,
    knownStoredIds,
    handleImagesOverCap,
    handleImagesEvicted,
  )

  const [shareOpen, setShareOpen] = useState(false)
  const shareMounted = useOpenedOnce(shareOpen)
  const [commentsOpen, setCommentsOpen] = useState(false)
  const toggleComments = useCallback(() => setCommentsOpen((open) => !open), [])
  const addComment = useCallback(
    () => excalidrawAPI?.setActiveTool(COMMENT_TOOL),
    [excalidrawAPI],
  )
  const { data: share } = useQuery({
    ...drawingShareQueryOptions(drawingId),
    enabled: !readOnly,
  })

  // The polled list also carries the space, so a tab that missed a move to a
  // shared space (another tab, another device) flips without waiting for its
  // next save to be refused. Nothing moves back to Private, so either source
  // saying shared wins; the list, updated by every move, comes first.
  const { data: listedSpace } = useQuery({
    ...drawingsQueryOptions(),
    select: (drawings) => drawings.find((d) => d.id === drawingId)?.space,
  })
  // Renames patch the list too. Trashed drawings are only in the detail.
  const { data: listedName } = useQuery({
    ...drawingsQueryOptions(),
    select: (drawings) => drawings.find((d) => d.id === drawingId)?.name,
  })
  const drawingName = listedName ?? drawing?.name
  // A shared space's drawing is always a Room, joined by id; a Private one
  // only while its Share link exists. Either way the Room is the only writer.
  const sharedSpaceId = [listedSpace, drawing?.space].find(
    (space) => space !== undefined && isSharedSpace(space),
  )
  const inSharedSpace = sharedSpaceId !== undefined
  const space = sharedSpaceId ?? PRIVATE_SPACE
  const roomPath = readOnly
    ? null
    : inSharedSpace
      ? roomPathForDrawing(drawingId)
      : share
        ? roomPathForToken(share.token)
        : null
  // Keyed on the room, so a later link to a repaired scene starts clean.
  const [unreadableRoom, setUnreadableRoom] = useState<string | null>(null)
  const handleSceneUnreadable = useCallback(
    () => setUnreadableRoom(roomPath),
    [roomPath],
  )
  const sceneUnreadable = roomPath !== null && unreadableRoom === roomPath

  // Link stopped, regenerated, or drawing trashed. Trash keeps the share row,
  // so only re-reading the drawing flips this tab to read-only. If the same
  // Room is still wanted after that, the server refused it; see below.
  const queryClient = useQueryClient()
  const [refusedRoom, setRefusedRoom] = useState<string | null>(null)
  const handleLinkDead = useCallback(
    (trashedBy: string | null) => {
      onLinkDead?.(trashedBy)
      const refused = roomPath
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: drawingShareQueryOptions(drawingId).queryKey,
        }),
        queryClient.invalidateQueries({
          queryKey: drawingQueryOptions(drawingId).queryKey,
        }),
      ]).then(() => setRefusedRoom(refused))
    },
    [queryClient, drawingId, onLinkDead, roomPath],
  )
  const roomRefused = roomPath !== null && refusedRoom === roomPath

  const room = useRoom({
    room: roomPath,
    // By id even in a link's Room: a member who can open it can read them.
    source: roomPathForDrawing(drawingId),
    // Members use their session name.
    name: null,
    excalidrawAPI,
    onLinkDead: handleLinkDead,
    onSceneUnreadable: handleSceneUnreadable,
    storedFileIds,
  })
  // In a space the member can only view: no edits, but presence, comments and
  // following still work. The Room's answer wins, as it enforces it.
  const canEditSpace = useCanEditSpace()
  const canEdit = !readOnly && (room.canEdit ?? canEditSpace(space))
  const canDraw = canEdit && !room.shutOut
  // Only the space's permission: a trashed drawing has its own banner.
  const viewOnly = !readOnly && inSharedSpace && !canEdit
  const navigate = useNavigate()
  useRoomNotices(room, () => {
    void navigate({
      to: "/login",
      search: { redirect: `/draw/${drawingId}` },
      // The notice said that unsaved edits are lost.
      ignoreBlocker: true,
    })
  })
  useRefreshLiveOnRoster(room.others)
  const followStatusFrame = useFollowStatusFrame(room)
  // Autosave stays live until the share query answers; the server refuses the
  // write if the drawing is shared or in Team.
  const isLive = !readOnly && (inSharedSpace || share != null)
  const reloadingScene = useReloadSceneAfterRoom(
    drawingId,
    isLive,
    excalidrawAPI,
    setDataCorrupt,
  )

  // The room refused this tab though the link still works, so nothing here
  // is saved. A fresh join may pass.
  useEffect(() => {
    if (!roomRefused) return
    const toastId = `room-refused:${drawingId}`
    toast.error(m.drawing_room_refused_title(), {
      id: toastId,
      duration: Number.POSITIVE_INFINITY,
      description: m.drawing_room_refused_description(),
    })
    return () => {
      toast.dismiss(toastId)
    }
  }, [roomRefused, drawingId])

  // The room refused the damaged stored scene, so nothing here is saved.
  useEffect(() => {
    if (!sceneUnreadable) return
    const toastId = `scene-unreadable:${drawingId}`
    toast.error(m.drawing_scene_unreadable_title(), {
      id: toastId,
      duration: Number.POSITIVE_INFINITY,
      description: inSharedSpace
        ? m.drawing_scene_unreadable_team()
        : m.drawing_scene_unreadable_shared(),
    })
    return () => {
      toast.dismiss(toastId)
    }
  }, [sceneUnreadable, drawingId, inSharedSpace])

  // A corrupt stored scene opens as an empty canvas; pause autosave until the
  // user acknowledges, so the next save doesn't silently overwrite the data.
  // Edits made while paused are recorded and saved once acknowledged.
  const [corruptAcknowledged, setCorruptAcknowledged] = useState(false)
  const autoSavePaused = isDataCorrupt && !corruptAcknowledged

  useEffect(() => {
    // Read-only view: nothing can save, so the "auto-save is paused" toast
    // and its "Edit anyway" escape hatch would only mislead.
    if (readOnly) return
    // Live: the room's refusal says it, and "Edit anyway" can't save there.
    // Waiting for the share query keeps this one from flashing first.
    if (inSharedSpace || share !== null) return
    if (!isDataCorrupt || corruptAcknowledged) return
    const toastId = `corrupt-scene:${drawingId}`
    toast.error(m.drawing_corrupt_title(), {
      id: toastId,
      duration: Number.POSITIVE_INFINITY,
      description: m.drawing_corrupt_description(),
      action: {
        label: m.drawing_corrupt_edit_anyway(),
        onClick: () => setCorruptAcknowledged(true),
      },
    })
    return () => {
      toast.dismiss(toastId)
    }
  }, [
    isDataCorrupt,
    corruptAcknowledged,
    drawingId,
    readOnly,
    inSharedSpace,
    share,
  ])

  // A solo private drawing is also kept on this device, so it opens offline
  // and a failed save waits there instead of being lost.
  const { data: userId } = useQuery({
    ...currentUserQueryOptions(),
    select: (user) => user.id,
  })
  const device = useDeviceCopy(
    userId,
    drawingId,
    knownStoredIds,
    supportsDeviceDrawings() &&
      drawing?.space === PRIVATE_SPACE &&
      share === null &&
      !readOnly &&
      !isLive &&
      !isDataCorrupt &&
      !reloadingScene,
  )
  // Shared or moved to Team: the Room owns it now. Unsent edits stay, and
  // sync as a new drawing.
  useEffect(() => {
    if (isLive && userId && supportsDeviceDrawings())
      // Waits for every editor, here and in other tabs, to let go first.
      void forgetDeviceDrawingWhenFree(userId, drawingId).catch(() => {})
  }, [isLive, userId, drawingId])
  const [waitingToSync, setWaitingToSync] = useState(false)
  // A save failed, and none has got through since.
  const [saveFailed, setSaveFailed] = useState(false)
  // Set with the state, so a flush that just failed is seen before a render.
  const waitingRef = useRef(false)
  const setWaiting = useCallback((waiting: boolean) => {
    waitingRef.current = waiting
    setWaitingToSync(waiting)
  }, [])
  // Live: the Room saves now, and the unsent edits sync as a new drawing. Also
  // reset as it ends, for a save that failed after the Room took over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs as isLive flips
  useEffect(() => {
    setWaiting(false)
    setSaveFailed(false)
  }, [isLive, setWaiting])
  const deviceSaving = device.saving
  const roomSaving = room.saving
  const flushDevice = device.flush
  const saveScene = useCallback(
    async (payload: ScenePayload) => {
      const deviceSaved = deviceSaving()
      const roomSaved = roomSaving()
      try {
        const result = await saveScenePayload(payload)
        if (result === "saved") {
          deviceSaved(payload)
          roomSaved()
          // Saved over it, after "Edit anyway".
          setDataCorrupt(false)
          setWaiting(false)
          setSaveFailed(false)
        }
        return result
      } catch (error) {
        // The latest edits are on neither: stop claiming the device has them.
        const kept = await flushDevice()
        setSaveFailed(true)
        setWaiting(kept)
        if (!kept) throw error
        return "skipped" as const
      }
    },
    [
      saveScenePayload,
      deviceSaving,
      roomSaving,
      flushDevice,
      setWaiting,
      setDataCorrupt,
    ],
  )

  const {
    status: saveStatus,
    handleChange,
    flush: flushAutoSave,
    isUnsaved,
  } = useAutoSave({
    toPayload: (scene: SceneData) => buildScenePayload(scene, knownStoredIds),
    getSignature: getScenePayloadSignature,
    onSave: saveScene,
    scopeId: `save-drawing:${drawingId}`,
    canReplace: isSmallChange,
    skipInitialChange: true,
    // `readOnly` also unwires onChange below; pausing here is belt and
    // braces so no code path can flush a save for a trashed drawing.
    // While live the room saves; changes are still recorded for when it
    // stops. After it stops, the stored scene replaces them first.
    paused: autoSavePaused || readOnly || isLive || reloadingScene,
    onError: (_error, repeated) => {
      // The save status stays up and says it, except in zen mode.
      if (repeated && !excalidrawAPI?.getAppState().zenModeEnabled) return
      toast.error(m.drawing_save_failed(), { id: "drawing-save-error" })
    },
  })

  const online = useOnline()
  const onDevice = waitingToSync || (!online && device.keeping)

  // A reload that fails holds autosave until the page is loaded again.
  const reloadStuck = useDelayedVisible(reloadingScene, 500)
  // Each has its own toast, but the phone bar must not say Saved either.
  const savingStopped =
    ((autoSavePaused || reloadStuck) && !isLive) ||
    roomRefused ||
    sceneUnreadable ||
    room.shutOut

  const retrying = !isLive && saveFailed
  useEffect(() => {
    if (!retrying) return
    // Resent even if unchanged: an undo may have returned to the last saved
    // scene, and the failed request may have landed or not.
    const retry = () => void flushAutoSave({ resend: true }).catch(() => {})
    const interval = setInterval(retry, 10_000)
    window.addEventListener("online", retry)
    return () => {
      clearInterval(interval)
      window.removeEventListener("online", retry)
    }
  }, [retrying, flushAutoSave])

  // Edits neither the server nor this device holds.
  const deviceHolds = device.holdsLatest
  const isUnsavedInRoom = room.isUnsaved
  const isAtRisk = useCallback(
    () => (isLive ? isUnsavedInRoom() : isUnsaved() && !deviceHolds()),
    [isLive, isUnsavedInRoom, isUnsaved, deviceHolds],
  )
  const flushRoomScene = room.flushScene
  const saveBeforeLeaving = useCallback(async () => {
    if (isLive) return flushRoomScene()
    if (await flushDevice()) return
    // Offline, the save would only wait for the network.
    if (!online) throw new Error("Offline")
    await flushAutoSave()
  }, [isLive, flushRoomScene, flushDevice, online, flushAutoSave])

  // Rejects while edits only sit on the device, so a share or a move to
  // Team never starts from a stale stored scene.
  const flushToServer = useCallback(async () => {
    await flushAutoSave()
    if (waitingRef.current)
      throw new Error("Changes are saved only on this device")
  }, [flushAutoSave])

  // Any move to Team or Duplicate flushes this canvas first, whichever menu
  // started it: the solo save, and the live Room's image uploads.
  const { requestMoveToSpace, registerFlush } = useMoveToSpaceDialog()
  const moveLabel = useMoveLabel(space)
  const flushRoomUploads = room.flushUploads
  useEffect(() => {
    if (readOnly) return
    return registerFlush(async () => {
      await Promise.all([flushToServer(), flushRoomUploads()])
    })
  }, [readOnly, registerFlush, flushToServer, flushRoomUploads])

  const roomChange = room.onChange
  const deviceChange = device.onChange
  const following = room.userToFollow !== null
  const handleSceneChange = useCallback(
    (
      elements: readonly OrderedExcalidrawElement[],
      appState: AppState,
      files: BinaryFiles,
    ) => {
      observeViewport(appState, following)
      if (readOnly) return
      // A room flags these itself, from the upload's answer.
      if (!isLive && excalidrawAPI) {
        for (const fileId of selectOversizedImages(
          elements,
          files,
          knownStoredIds,
        )) {
          markImageStatus(excalidrawAPI, fileId, "error")
          toastImageTooLarge()
        }
      }
      // One object, so both savers share the payload built from it.
      const scene = { elements, appState, files }
      handleChange(scene)
      // No-op until the device copy is kept.
      deviceChange(scene)
      // No-op until the room is joined.
      roomChange(elements, appState, files)
    },
    [
      observeViewport,
      following,
      readOnly,
      handleChange,
      deviceChange,
      roomChange,
      isLive,
      excalidrawAPI,
      knownStoredIds,
    ],
  )

  const embeds = useEmbeds(excalidrawAPI, !canDraw)
  const embedsMenu = embeds.menu
  const connectionStatus = room.connectionStatus
  const unsaved = canEdit && room.unsaved
  const isShared = share != null
  const name = drawingName ?? ""
  const rename = renameMutation.mutate

  // Excalidraw skips a render only when every prop is the one it had, its
  // children too, and rendering its whole UI is what makes a re-render slow.
  const renderTopLeftUI = useCallback(
    (isMobile: boolean) =>
      isMobile ? (
        <PhoneBar
          drawingId={drawingId}
          name={name}
          trashed={readOnly}
          canEdit={canEdit}
          saveStatus={saveStatus}
          savingStopped={savingStopped}
          unsaved={unsaved}
          onDevice={onDevice}
          connection={connectionStatus}
          onRename={(name) =>
            rename({ data: { id: drawingId, updateData: { name } } })
          }
        />
      ) : (
        <TopLeftControls
          // `key` resets the uncontrolled input when the cached drawing name
          // changes from outside (e.g., rename triggered in the sidebar).
          key={name}
          initialName={name}
          readOnly={!canEdit}
          onToggleSidebar={toggleSidebar}
          onSubmit={(newName) => {
            const trimmed = newName.trim()
            if (!trimmed || trimmed === name) return
            rename({ data: { id: drawingId, updateData: { name: trimmed } } })
          }}
        />
      ),
    [
      drawingId,
      name,
      readOnly,
      canEdit,
      saveStatus,
      savingStopped,
      unsaved,
      onDevice,
      connectionStatus,
      rename,
      toggleSidebar,
    ],
  )
  const renderTopRightUI = useCallback(
    // On phones the menu has these. An empty result, not null: null brings back
    // Excalidraw's own Library and pen mode buttons, which are there too.
    (isMobile: boolean) => (
      <>
        {!isMobile && (
          <>
            {viewOnly && <ViewOnlyLabel />}
            <PresenceAvatars room={room} className={PRESENCE_CLASS} />
            <CommentsButton
              drawingId={drawingId}
              active={commentsOpen}
              onClick={toggleComments}
              className={SHARE_BUTTON_CLASS}
            />
            {canEdit && (
              <Button
                data-tour="share"
                onClick={() => setShareOpen(true)}
                aria-label={m.drawing_share()}
                title={m.drawing_share()}
                className={SHARE_BUTTON_CLASS}
              >
                <Share2Icon className="h-3.5 w-3.5" />
                <span className={SHARE_LABEL_CLASS}>{m.drawing_share()}</span>
                {isShared && <SharingDot />}
              </Button>
            )}
          </>
        )}
      </>
    ),
    [
      room,
      drawingId,
      commentsOpen,
      toggleComments,
      canEdit,
      viewOnly,
      isShared,
    ],
  )
  const canvasChildren = useMemo(() => {
    const shareItem = canEdit && (
      <MainMenu.Item
        className={SHARE_MENU_ITEM_CLASS}
        icon={<Share2Icon className="h-4 w-4" />}
        onSelect={() => setShareOpen(true)}
      >
        <span className="inline-flex items-center gap-1.5">
          {m.drawing_share()}
          {isShared && <SharingDot />}
        </span>
      </MainMenu.Item>
    )
    const commentsItem = (
      <MainMenu.Item
        // Trashed drawings have no top-right bar, so the menu is the way in.
        className={readOnly ? undefined : SHARE_MENU_ITEM_CLASS}
        icon={<MessageSquareIcon className="h-4 w-4" />}
        onSelect={toggleComments}
      >
        <span className="inline-flex items-center gap-1.5">
          {m.comments_title()}
          <LayoutOnly phone>
            <UnreadBadge drawingId={drawingId} />
          </LayoutOnly>
        </span>
      </MainMenu.Item>
    )
    return (
      <>
        <MainMenu>
          <LayoutOnly phone>
            {commentsItem}
            {shareItem}
          </LayoutOnly>
          <MenuParticipants room={room} className={PRESENCE_MENU_ROW_CLASS} />
          <MainMenu.Item
            icon={<PanelLeftIcon className="h-4 w-4" />}
            onSelect={toggleSidebar}
          >
            {m.drawing_menu_drawings()}
          </MainMenu.Item>
          {canEdit && <PhoneMenuItems />}
          <LayoutOnly phone={false}>
            {shareItem}
            {commentsItem}
          </LayoutOnly>
          {canEdit && requestMoveToSpace && moveLabel && (
            <MainMenu.Item
              icon={<Users className="h-4 w-4" />}
              onSelect={() =>
                requestMoveToSpace(
                  { type: "drawing", id: drawingId, space },
                  name,
                )
              }
            >
              {moveLabel}
            </MainMenu.Item>
          )}
          <MainMenu.Separator />
          <MainMenu.DefaultItems.LoadScene />
          <MainMenu.DefaultItems.SaveToActiveFile />
          {embedsMenu}
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ClearCanvas />
          <CanvasBackground />
        </MainMenu>
        {/* Who can edit reads it in the phone bar. */}
        {!canEdit && (
          <PhoneReconnecting status={connectionStatus} unsaved={false} />
        )}
        {/* No autosave in read-only mode, so no save status to report. */}
        {!readOnly && (
          <FooterRightPortal>
            <ReconnectingIndicator
              status={connectionStatus}
              unsaved={unsaved}
              className="order-first mr-2 h-auto self-stretch"
            />
            {canEdit && (
              <AutoSaveStatusPill status={saveStatus} onDevice={onDevice} />
            )}
          </FooterRightPortal>
        )}
      </>
    )
  }, [
    room,
    connectionStatus,
    unsaved,
    toggleSidebar,
    canEdit,
    isShared,
    readOnly,
    toggleComments,
    requestMoveToSpace,
    moveLabel,
    drawingId,
    space,
    name,
    embedsMenu,
    saveStatus,
    onDevice,
  ])
  if (!drawing || drawingName === undefined || !initialData) return null

  return (
    // `isolate`: Excalidraw's phone bars have a z-index above the app's
    // sheets and dialogs, and would show through them.
    <div
      ref={embeds.canvasRef}
      className={cn(
        "@container/canvas relative isolate size-full",
        // How far the phone bar keeps clear of a notch. The trash banner is
        // above the bar, and does it there.
        readOnly
          ? "[--phone-safe-top:0px]"
          : "[--phone-safe-top:env(safe-area-inset-top,0px)]",
        !canDraw && READ_ONLY_CLASS,
      )}
    >
      <Excalidraw
        {...embeds.props}
        className="member-canvas"
        imageOptions={IMAGE_OPTIONS}
        initialData={getInitialData}
        initialState={initialState}
        onExcalidrawAPI={setExcalidrawAPI}
        // Controlled: the canvas renders in the app theme, and a theme baked
        // into the saved scene state is ignored on load. With the prop set,
        // Excalidraw disables its toggleTheme action, which also retires the
        // Shift+Alt+D shortcut; `toggleTheme: false` pins that down.
        theme={canvasTheme}
        langCode={getLocale()}
        viewModeEnabled={canDraw ? undefined : true}
        onChange={handleSceneChange}
        onPointerUpdate={readOnly ? undefined : room.onPointerUpdate}
        onScrollChange={readOnly ? undefined : room.onScrollChange}
        onLibraryChange={handleLibraryChange}
        // "Save to file" waits for images still loading.
        onExport={room.imagesLoaded}
        userToFollow={room.userToFollow}
        viewportStatusFrame={followStatusFrame}
        renderTopLeftUI={renderTopLeftUI}
        renderTopRightUI={readOnly ? undefined : renderTopRightUI}
        UIOptions={UI_OPTIONS}
      >
        {canvasChildren}
      </Excalidraw>
      {embeds.controls}
      {/* Trashed: the banner's palette section stands in. */}
      {!readOnly && (
        <DrawingPaletteContext
          drawingId={drawingId}
          onAddComment={addComment}
        />
      )}
      <CommentsLayer
        drawingId={drawingId}
        excalidrawAPI={excalidrawAPI}
        readOnly={readOnly}
        panelOpen={commentsOpen}
        onPanelOpenChange={setCommentsOpen}
      />
      {canDraw && (
        <DrawingEditCard
          drawingId={drawingId}
          excalidrawAPI={excalidrawAPI}
          theme={canvasTheme}
        />
      )}
      <UnsavedChangesDialog
        isUnsaved={isAtRisk}
        save={saveBeforeLeaving}
        // Away from the Room: its next answer says if the session ended.
        refuseLogin={isLive && connectionStatus !== "connected"}
      />
      {canEdit && shareMounted && (
        <ShareDialog
          drawingId={drawingId}
          space={space}
          open={shareOpen}
          onOpenChange={setShareOpen}
          onBeforeCreate={flushToServer}
        />
      )}
    </div>
  )
}

export default DrawingCanvas

/** The color picker and the line above it. View mode has neither. */
function CanvasBackground() {
  if (useExcalidrawStateValue("viewModeEnabled")) return null
  return (
    <>
      <MainMenu.Separator />
      <MainMenu.DefaultItems.ChangeCanvasBackground />
    </>
  )
}
