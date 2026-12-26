import { QueryClient } from "@tanstack/react-query"
import { createRouter } from "@tanstack/react-router"
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query"
import { AppErrorPage } from "@/components/app-error-page"
// Import the generated route tree
import { routeTree } from "./routeTree.gen"

// Create a new router instance
export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60 * 5, // 5 min
        gcTime: 1000 * 60 * 60, // 1 hour
        refetchOnWindowFocus: false,
      },
    },
  })

  const router = createRouter({
    routeTree,
    context: {
      queryClient,
    },

    defaultPreload: "intent",
    // Soon enough that a click never looks ignored. The loading screens fade
    // in, so a load that ends just after this doesn't flash one, and none has
    // to stay longer than its load.
    defaultPendingMs: 80,
    defaultPendingMinMs: 0,
    // The server has no error boundaries, so a page that fails there would show
    // the router's plain error until the app starts. In the browser the error
    // goes up to the _app page's or the root's own error page.
    ...(typeof window === "undefined" && {
      defaultErrorComponent: AppErrorPage,
    }),
  })

  setupRouterSsrQueryIntegration({ router, queryClient })

  return router
}
