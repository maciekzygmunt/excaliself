import { createFileRoute } from "@tanstack/react-router"
import { lazy, Suspense } from "react"
import { clientOnlyImport } from "@/lib/client-only-import"
import { m } from "@/paraglide/messages"

const OfflineWorkspace = lazy(
  import.meta.env.SSR
    ? clientOnlyImport
    : () => import("@/features/offline/OfflineWorkspace"),
)

export const Route = createFileRoute("/offline")({
  ssr: false,
  component: () => (
    <Suspense
      fallback={
        <p className="p-6 text-sm" role="status">
          {m.offline_opening()}
        </p>
      }
    >
      <OfflineWorkspace />
    </Suspense>
  ),
})
