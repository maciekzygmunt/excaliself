import { useForm } from "@tanstack/react-form"
import { useMutation } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { AuthPage } from "@/components/auth-page"
import { FormTextField } from "@/components/form-text-field"
import { SsoButtons } from "@/components/sso-buttons"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import {
  serverErrorMessage,
  ssoRedirectErrorMessage,
} from "@/features/auth/errors"
import { registerFormSchema } from "@/features/auth/schema"
import { getSignInOptions, type SignInOptions } from "@/features/auth/server"
import { registerWithInvite, validateInvite } from "@/features/invites/server"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute("/invite")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { token: string; error?: string } => ({
    token: (search.token as string) || "",
    // Set by Better Auth when an SSO sign-in fails.
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  loaderDeps: ({ search }) => ({ token: search.token }),
  // A dead link renders an explanation in place — never a silent redirect
  // to /login.
  loader: async ({ deps }) => {
    const [invite, signIn] = await Promise.all([
      deps.token ? validateInvite({ data: deps.token }) : null,
      getSignInOptions(),
    ])
    return { invite, signIn }
  },
  component: InvitePage,
})

function InvitePage() {
  const { invite, signIn } = Route.useLoaderData()
  if (!invite) return <DeadInvitePage />
  return <JoinPage inviterName={invite.inviterName} signIn={signIn} />
}

function DeadInvitePage() {
  return (
    <AuthPage
      title={m.auth_invite_dead_title()}
      subtitle={m.auth_invite_dead_subtitle()}
    >
      <Button
        render={<Link to="/login" />}
        nativeButton={false}
        variant="primary"
        size="lg"
        className="w-full"
      >
        {m.auth_go_to_sign_in()}
      </Button>
    </AuthPage>
  )
}

// The account comes from a first SSO sign-in, which carries the invite token,
// or from the password form unless SSO_ONLY. A failed SSO sign-in comes back
// here, so a retry still carries the token.
function JoinPage({
  inviterName,
  signIn,
}: {
  inviterName: string | null
  signIn: SignInOptions
}) {
  const { token, error } = Route.useSearch()
  return (
    <AuthPage
      title={
        inviterName
          ? m.auth_invite_title_named({ name: inviterName })
          : m.auth_invite_title()
      }
      subtitle={m.auth_invite_subtitle()}
    >
      <SsoButtons
        redirectError={error && ssoRedirectErrorMessage(error, signIn.ssoOnly)}
        providers={signIn.ssoProviders}
        ssoOnly={signIn.ssoOnly}
        inviteToken={token}
        callbackURL="/"
        errorCallbackURL={`/invite?${new URLSearchParams({ token })}`}
      />
      {!signIn.ssoOnly && <RegisterForm token={token} />}
    </AuthPage>
  )
}

function RegisterForm({ token }: { token: string }) {
  const navigate = useNavigate()
  const [error, setError] = useState<string>()

  // registerWithInvite signs the new member in on the same request, so
  // success goes straight to Home — no bounce through /login.
  const { mutateAsync: register } = useMutation({
    mutationFn: registerWithInvite,
    // Offline, fail at once instead of waiting without a word.
    networkMode: "always",
    onSuccess: () => navigate({ to: "/" }),
    onError: (err) => setError(serverErrorMessage(err, m.auth_invite_failed())),
  })

  // Credentials only — no name field: members go by their email prefix
  // until they set a display name in Settings (spec §5.12).
  const form = useForm({
    defaultValues: { email: "", password: "", confirmPassword: "" },
    validators: { onSubmit: registerFormSchema },
    onSubmit: async ({ value }) => {
      // onError shows it.
      await register({
        data: {
          token,
          email: value.email,
          password: value.password,
        },
      }).catch(() => {})
    },
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setError(undefined)
        form.handleSubmit()
      }}
      className="space-y-4"
    >
      <FieldGroup>
        <form.Field
          name="email"
          children={(field) => (
            <FormTextField
              field={field}
              label={m.auth_email_label()}
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              required
            />
          )}
        />
        <form.Field
          name="password"
          children={(field) => (
            <FormTextField
              field={field}
              label={m.auth_password_label()}
              type="password"
              revealable
              autoComplete="new-password"
              required
            />
          )}
        />
        <form.Field
          name="confirmPassword"
          children={(field) => (
            <FormTextField
              field={field}
              label={m.auth_confirm_password_label()}
              type="password"
              revealable
              autoComplete="new-password"
              required
            />
          )}
        />
      </FieldGroup>
      <FieldError>{error}</FieldError>
      <form.Subscribe selector={(s) => [s.canSubmit, s.isSubmitting] as const}>
        {([canSubmit, isSubmitting]) => (
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="mt-2 w-full"
            disabled={!canSubmit}
          >
            {isSubmitting ? m.auth_invite_submitting() : m.auth_invite_submit()}
          </Button>
        )}
      </form.Subscribe>
    </form>
  )
}
