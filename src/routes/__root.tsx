import { TanStackDevtools } from "@tanstack/react-devtools"
import type { QueryClient } from "@tanstack/react-query"
import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools"
import {
  createRootRouteWithContext,
  HeadContent,
  Scripts,
} from "@tanstack/react-router"
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { Toaster } from "@/components/ui/sonner"
import { env } from "@/env"
import {
  BROWSER_MAX_IMAGE_BYTES,
  IMAGE_CAP_META,
} from "@/features/collab/browser-image-cap"
import { MAX_IMAGE_BYTES } from "@/features/collab/image-cap"
import { PRODUCT_NAME } from "@/lib/document-title"
// Registers the locale strategies before anything calls getLocale().
import "@/lib/language"
import { resolveOrigin } from "@/lib/site-origin"
import { THEME_COLORS, themeBootstrapScript } from "@/lib/theme"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"
import appCss from "../styles.css?url"

// Set by the excalidrawFonts plugin in vite.config.ts.
declare const __EXCALIDRAW_ASSET_PATH__: string

interface MyRouterContext {
  queryClient: QueryClient
}

const getSiteConfig = createServerFn({ method: "GET" }).handler(async () => {
  const request = getRequest()
  const origin = resolveOrigin({
    baseUrl: env.BASE_URL,
    headers: request.headers,
    requestUrl: request.url,
  })
  return {
    origin,
    embedOrigins: env.EMBED_ORIGINS,
    maxImageBytes: MAX_IMAGE_BYTES,
  }
})

// Capture the server-rendered policy before HeadContent can be replaced
// during client navigation. The root loader owns it for all canvases.
const clientOrigins =
  typeof document === "undefined"
    ? []
    : (document
        .querySelector<HTMLMetaElement>('meta[name="embed-origins"]')
        ?.content.split(",")
        .filter(Boolean) ?? [])

export const Route = createRootRouteWithContext<MyRouterContext>()({
  // Crawlers only see the SSR pass, where the origin comes from the request;
  // on the client the loader stays local so navigations never RPC for it.
  loader: async () => {
    if (typeof window !== "undefined") {
      return {
        origin: window.location.origin,
        embedOrigins: clientOrigins,
        maxImageBytes: BROWSER_MAX_IMAGE_BYTES,
      }
    }
    return getSiteConfig()
  },
  head: ({ loaderData }) => {
    // og:image must be absolute to resolve in link previews (spec §1).
    const ogImage = `${loaderData?.origin ?? ""}/og.png`
    // Spec §1: the product tagline, also in the auth panel corner.
    const tagline = m.app_tagline()
    return {
      meta: [
        {
          charSet: "utf-8",
        },
        {
          name: "embed-origins",
          content: loaderData?.embedOrigins.join(",") ?? "",
        },
        {
          name: IMAGE_CAP_META,
          content: String(loaderData?.maxImageBytes ?? ""),
        },
        {
          name: "viewport",
          content: "width=device-width, initial-scale=1",
        },
        {
          name: "theme-color",
          content: THEME_COLORS.light,
        },
        {
          title: PRODUCT_NAME,
        },
        {
          name: "description",
          content: tagline,
        },
        {
          property: "og:type",
          content: "website",
        },
        {
          property: "og:site_name",
          content: PRODUCT_NAME,
        },
        {
          property: "og:title",
          content: PRODUCT_NAME,
        },
        {
          property: "og:description",
          content: tagline,
        },
        {
          property: "og:image",
          content: ogImage,
        },
        {
          property: "og:image:width",
          content: "1200",
        },
        {
          property: "og:image:height",
          content: "630",
        },
        {
          name: "twitter:card",
          content: "summary_large_image",
        },
        {
          name: "twitter:title",
          content: PRODUCT_NAME,
        },
        {
          name: "twitter:description",
          content: tagline,
        },
        {
          name: "twitter:image",
          content: ogImage,
        },
      ],
      links: [
        {
          rel: "icon",
          href: "/favicon.ico",
          sizes: "48x48",
        },
        {
          rel: "icon",
          type: "image/svg+xml",
          href: "/favicon.svg",
        },
        {
          rel: "apple-touch-icon",
          href: "/apple-touch-icon.png",
        },
        {
          rel: "manifest",
          href: "/manifest.json",
        },
        // Fonts are self-hosted (@fontsource, bundled into appCss) — a
        // self-hosted product must not phone a font CDN at runtime.
        {
          rel: "stylesheet",
          href: appCss,
        },
      ],
    }
  },
  errorComponent: () => (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-destructive/10 text-lg text-destructive">
          !
        </div>
        <p className="text-sm text-foreground">{m.app_error_title()}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {m.app_error_hint()}
        </p>
      </div>
    </div>
  ),
  notFoundComponent: () => (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-lg text-muted-foreground">
          ?
        </div>
        <p className="text-sm text-foreground">{m.app_not_found_title()}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {m.app_not_found_hint()}
        </p>
      </div>
    </div>
  ),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    // The bootstrap script may add .dark before hydration; the class is
    // client-only state, so the mismatch with the SSR'd markup is expected.
    <html lang={getLocale()} suppressHydrationWarning>
      <head>
        <HeadContent />
        {/* After HeadContent so the theme-color meta it renders already
            exists; blocks parsing, so the theme is set before first paint. */}
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: static theme bootstrap, no user input
          dangerouslySetInnerHTML={{ __html: themeBootstrapScript }}
        />
        {/* Excalidraw loads its fonts from here, not from esm.sh. */}
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: static build-time path, no user input
          dangerouslySetInnerHTML={{
            __html: `window.EXCALIDRAW_ASSET_PATH=${JSON.stringify(__EXCALIDRAW_ASSET_PATH__)}`,
          }}
        />
      </head>
      <body className="min-h-screen bg-background font-sans antialiased">
        {children}
        <Toaster />
        {import.meta.env.DEV && (
          <TanStackDevtools
            config={{
              position: "bottom-right",
            }}
            plugins={[
              {
                name: "Tanstack Router",
                render: <TanStackRouterDevtoolsPanel />,
              },
              {
                name: "Tanstack Query",
                render: <ReactQueryDevtoolsPanel />,
              },
            ]}
          />
        )}
        <Scripts />
      </body>
    </html>
  )
}
