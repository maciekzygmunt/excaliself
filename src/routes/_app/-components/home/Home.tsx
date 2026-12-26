import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Plus } from "lucide-react"
import { useMemo } from "react"
import { DrawingGallery } from "@/components/drawing-gallery/DrawingGallery"
import { TeamEmpty } from "@/components/drawing-gallery/GalleryEmpty"
import { IllustratedEmptyState } from "@/components/illustrated-empty-state"
import { useCanEditSpace, useSpaceInfo } from "@/components/space-label"
import { KEYCAP_CLASS } from "@/components/ui/button"
import { FileDropZone } from "@/features/drawings/file-drop"
import { useTrashDrawing } from "@/features/drawings/mutations"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { inBrowsedSpace, useBrowsedSpace } from "@/features/spaces/browse"
import { isSharedSpace, PRIVATE_SPACE } from "@/features/spaces/space-ids"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { useCreateDialog } from "../CreateDialog"
import { useMoveToSpaceDialog } from "../MoveToSpaceDialog"
import { PageTitle, PHONE_PAGE_CLASS } from "../PageTitle"

const RECENT_LIMIT = 8

export function Home({ isAdmin }: { isAdmin: boolean }) {
  const space = useBrowsedSpace()
  const { data: allDrawings = [], isPending } = useQuery(drawingsQueryOptions())
  const { data: allFolders = [] } = useQuery(foldersQueryOptions())
  const drawings = useMemo(
    () => inBrowsedSpace(allDrawings, space),
    [allDrawings, space],
  )
  const folders = useMemo(
    () => inBrowsedSpace(allFolders, space),
    [allFolders, space],
  )
  const { openCreateDrawingDialog } = useCreateDialog()
  const trashDrawing = useTrashDrawing()
  const { requestMoveToSpace } = useMoveToSpaceDialog()
  const spaceInfo = useSpaceInfo()
  const canEdit = useCanEditSpace()(space ?? PRIVATE_SPACE)

  return (
    <FileDropZone
      target={
        canEdit ? { folderId: null, space: space ?? PRIVATE_SPACE } : null
      }
      className="h-full overflow-y-auto"
    >
      <div
        className={cn(
          "mx-auto flex min-h-full w-full max-w-4xl flex-col px-6 py-8",
          PHONE_PAGE_CLASS,
        )}
      >
        <PageTitle space={space} className="pb-4 md:sr-only">
          {m.sidebar_home()}
        </PageTitle>
        <div className="flex items-center justify-between pb-5">
          <h2 className="text-sm font-semibold tracking-[-0.01em] text-foreground">
            {m.home_recent()}
          </h2>
          <div className="flex items-center gap-4">
            {/* Pointless next to the empty state — only offered once there is
                something to browse */}
            {drawings.length > 0 && (
              <Link
                to="/drawings"
                search={space && isSharedSpace(space) ? { space } : {}}
                className="touch-target text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {m.home_view_all()}
              </Link>
            )}
            <button
              type="button"
              onClick={() => openCreateDrawingDialog()}
              className={cn(
                KEYCAP_CLASS,
                "touch-target flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium max-md:hidden",
              )}
            >
              <Plus className="h-3.5 w-3.5 text-iris" strokeWidth={2.5} />
              {m.sidebar_new_drawing()}
            </button>
          </div>
        </div>

        <DrawingGallery
          drawings={drawings}
          folders={folders}
          isPending={isPending}
          limit={RECENT_LIMIT}
          loadingLabel={m.home_loading()}
          onTrash={trashDrawing}
          onMoveToSpace={requestMoveToSpace}
          selectable
          empty={
            space && isSharedSpace(space) ? (
              <div className="wrap-anywhere">
                <TeamEmpty
                  space={spaceInfo(space).label}
                  onCreate={canEdit ? openCreateDrawingDialog : null}
                />
              </div>
            ) : (
              <IllustratedEmptyState
                isAdmin={isAdmin}
                onCreate={openCreateDrawingDialog}
              />
            )
          }
        />
      </div>
    </FileDropZone>
  )
}
