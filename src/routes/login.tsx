import { createFileRoute, useSearch } from "@tanstack/react-router"
import { AuthPage } from "@/components/auth-page"
import { SignInForm } from "@/components/sign-in-form"
import { SsoButtons } from "@/components/sso-buttons"
import { demoAdmin } from "@/db/demo-content"
import { ssoRedirectErrorMessage } from "@/features/auth/errors"
import { getSignInOptions } from "@/features/auth/server"
import { resolveRedirect } from "@/lib/redirects"
import { setupMiddleware } from "@/middleware/setup"
import { m } from "@/paraglide/messages"
import { getLocale } from "@/paraglide/runtime"

type LoginSearch = { redirect?: string; error?: string }

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): LoginSearch => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
    // Set by Better Auth when an SSO sign-in fails.
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  server: { middleware: [setupMiddleware] },
  loader: () => getSignInOptions(),
  component: LoginPage,
})

function LoginPage() {
  const { redirect, error } = useSearch({ from: "/login" })
  const { previewMode, ssoProviders, ssoOnly, ssoAllowedDomains } =
    Route.useLoaderData()
  const howToJoin = (
    <p>
      {ssoAllowedDomains.length > 0
        ? m.auth_login_new_sso({
            domains: new Intl.ListFormat(getLocale(), {
              type: "disjunction",
            }).format(ssoAllowedDomains),
          })
        : m.auth_login_invite_only()}
    </p>
  )

  return (
    <AuthPage title={m.auth_login_title()} subtitle={m.auth_login_subtitle()}>
      {error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {ssoRedirectErrorMessage(error, ssoOnly)}
        </p>
      )}
      <SsoButtons
        providers={ssoProviders}
        ssoOnly={ssoOnly}
        callbackURL={resolveRedirect(redirect)}
        errorCallbackURL={
          redirect ? `/login?${new URLSearchParams({ redirect })}` : "/login"
        }
      />
      {ssoOnly ? (
        <div className="text-xs text-muted-foreground">{howToJoin}</div>
      ) : (
        <SignInForm
          // A document load, so nothing cached for another account survives.
          onSignedIn={() => {
            window.location.href = resolveRedirect(redirect)
          }}
        >
          <div className="space-y-1 pt-1 text-xs text-muted-foreground">
            {howToJoin}
            <p>{m.auth_login_forgot()}</p>
            {/* For everyone: a hint tied to an account would reveal it. */}
            {ssoProviders.length > 0 && <p>{m.auth_login_sso_hint()}</p>}
          </div>
        </SignInForm>
      )}
      {previewMode && <PreviewShortcuts redirect={redirect} />}
    </AuthPage>
  )
}

// PR previews only. Plain links: /preview/login is a server route. It
// checks the redirect itself.
function PreviewShortcuts({ redirect }: { redirect?: string }) {
  const href = (params: Record<string, string>) => {
    const query = new URLSearchParams({
      ...params,
      ...(redirect && { redirect }),
    }).toString()
    return query ? `/preview/login?${query}` : "/preview/login"
  }
  return (
    <div className="mt-8 space-y-2 rounded-lg border border-dashed border-muted-foreground/40 p-4 text-sm">
      <p className="font-medium text-foreground">Preview</p>
      <a href={href({ account: "new" })} className="block underline">
        Sign in as a new test account
      </a>
      <a href={href({})} className="block underline">
        Sign in as {demoAdmin.email}
      </a>
    </div>
  )
}
