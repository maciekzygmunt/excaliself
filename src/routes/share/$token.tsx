import {
  createFileRoute,
  redirect,
  useNavigate,
  useRouter,
} from "@tanstack/react-router"
import { lazy, Suspense, useState } from "react"
import { Mark } from "@/components/identity"
import { resolveShareToken } from "@/features/shares/server"
import { isOpenAsShared } from "@/features/spaces/server"
import { useApplyTheme } from "@/hooks/use-theme"
import { clientOnlyImport } from "@/lib/client-only-import"
import { useDocumentTitle } from "@/lib/document-title"
import { m } from "@/paraglide/messages"
import { DeadLink } from "./-components/DeadLink"
import { DrawingDamaged } from "./-components/DrawingDamaged"
import { DrawingFull } from "./-components/DrawingFull"
import { SignInGate } from "./-components/SignInGate"
import { TooManyAttempts } from "./-components/TooManyAttempts"

// Client-only, so Excalidraw stays out of the server bundle.
const loadSharedCanvas = import.meta.env.SSR
  ? clientOnlyImport
  : () => import("./-components/SharedCanvas")
const SharedCanvas = lazy(loadSharedCanvas)

const LoadingState = () => (
  <div
    role="status"
    aria-label={m.guest_loading()}
    className="flex h-dvh items-center justify-center bg-card"
  >
    <Mark className="h-8 w-8 animate-pulse text-iris motion-reduce:animate-none" />
  </div>
)

export const Route = createFileRoute("/share/$token")({
  ssr: false,
  // ?full shows the room-full state; a search param so retry just drops it.
  validateSearch: (search: Record<string, unknown>): { full?: boolean } =>
    "full" in search ? { full: true } : {},
  // Re-runs per navigation (staleTime 0), so a stopped link dies on next load.
  loader: async ({ params }) => {
    // Alongside the drawing, not after it. A failure is the render's to report.
    loadSharedCanvas().catch(() => {})
    const visit = await resolveShareToken({ data: params.token })
    // The drawing page applies the usual Team access rule.
    if (visit.status === "moved")
      throw redirect({
        to: "/draw/$id",
        params: { id: visit.drawingId },
        replace: true,
      })
    return visit
  },
  // The same preview for every token, so it never tells if a link is live.
  head: ({ matches }) => {
    // The router types every match as this route's; the first is the root.
    const site = matches[0].loaderData as { origin?: string } | undefined
    const title = m.share_preview_title()
    const description = m.share_preview_description()
    const image = `${site?.origin ?? ""}/og-share.png`
    return {
      meta: [
        // Guests get Excalidraw's own controls, which don't expect a notch.
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:image", content: image },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        { name: "twitter:image", content: image },
      ],
    }
  },
  component: SharePage,
  pendingComponent: LoadingState,
})

function SharePage() {
  const resolution = Route.useLoaderData()
  const { token } = Route.useParams()
  const { full } = Route.useSearch()
  const router = useRouter()
  const navigate = useNavigate({ from: "/share/$token" })
  // Not in the URL: a reload should try the room again.
  const [sceneUnreadable, setSceneUnreadable] = useState(false)
  // The bootstrap script forces light on load; this covers SPA navigation.
  useApplyTheme("light")
  useDocumentTitle(
    resolution.status === "ok" ? resolution.drawing.name : undefined,
  )

  if (resolution.status === "throttled")
    return <TooManyAttempts onRetry={() => router.invalidate()} />

  if (resolution.status === "dead") return <DeadLink />

  if (resolution.status === "signin") {
    // Replays the loader with the new session cookie.
    return (
      <SignInGate
        drawingName={resolution.drawingName}
        onSignedIn={() => router.invalidate()}
      />
    )
  }

  if (full)
    return (
      <DrawingFull onRetry={() => navigate({ search: {}, replace: true })} />
    )

  if (sceneUnreadable) return <DrawingDamaged />

  // A members link dies when its drawing moves to Team; the member can then
  // open it by id. Anything else goes back to the loader: dead or sign-in.
  const handleLinkDead = async () => {
    const { audience, drawing } = resolution
    if (audience === "members" && (await isOpenAsShared({ data: drawing.id })))
      return navigate({ to: "/draw/$id", params: { id: drawing.id } })
    return router.invalidate()
  }

  return (
    <Suspense fallback={<LoadingState />}>
      <SharedCanvas
        key={resolution.drawing.id}
        drawing={resolution.drawing}
        storedFileIds={resolution.storedFileIds}
        token={token}
        permission={resolution.permission}
        onRoomFull={() => navigate({ search: { full: true }, replace: true })}
        onLinkDead={() =>
          void handleLinkDead().catch(() => router.invalidate())
        }
        onSceneUnreadable={() => setSceneUnreadable(true)}
      />
    </Suspense>
  )
}
