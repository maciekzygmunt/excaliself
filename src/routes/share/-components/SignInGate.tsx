import { useQuery } from "@tanstack/react-query"
import { AuthPage } from "@/components/auth-page"
import { SignInForm } from "@/components/sign-in-form"
import { SsoButtons } from "@/components/sso-buttons"
import { signInOptionsQueryOptions } from "@/features/auth/queries"
import { m } from "@/paraglide/messages"

type Props = {
  drawingName: string
  onSignedIn: () => void
}

/** Renders on /share/<token>, not /login, so signing in keeps the URL. */
export function SignInGate({ drawingName, onSignedIn }: Props) {
  const { data, isPending } = useQuery(signInOptionsQueryOptions())
  // The share page is client-only, so location is always there.
  const here = window.location.pathname
  const returnNote = (
    <p className="pt-2 text-center text-xs text-muted-foreground">
      {m.guest_gate_return()}
    </p>
  )

  return (
    <AuthPage
      title={m.guest_gate_title()}
      subtitle={m.guest_gate_subtitle({ name: drawingName })}
    >
      <SsoButtons
        providers={data?.ssoProviders ?? []}
        ssoOnly={data?.ssoOnly}
        callbackURL={here}
        // /login shows why SSO failed, then returns here.
        errorCallbackURL={`/login?${new URLSearchParams({ redirect: here })}`}
      />
      {data?.ssoOnly
        ? returnNote
        : // Waits for the options, so SSO_ONLY never flashes a password form.
          !isPending && (
            <SignInForm onSignedIn={onSignedIn}>{returnNote}</SignInForm>
          )}
    </AuthPage>
  )
}
