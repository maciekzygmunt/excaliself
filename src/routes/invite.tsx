import { useForm } from "@tanstack/react-form"
import { useMutation } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { AuthPage } from "@/components/auth-page"
import { FormTextField } from "@/components/form-text-field"
import { SsoButtons } from "@/components/sso-buttons"
import { Button } from "@/components/ui/button"
import { FieldGroup } from "@/components/ui/field"
import { registerFormSchema } from "@/features/auth/schema"
import { getSignInOptions } from "@/features/auth/server"
import type { SsoProvider } from "@/features/auth/sso"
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
  if (signIn.ssoOnly)
    return (
      <SsoInvitePage
        inviterName={invite.inviterName}
        providers={signIn.ssoProviders}
      />
    )
  return <RegisterPage inviterName={invite.inviterName} />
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
        className="w-full"
      >
        {m.auth_go_to_sign_in()}
      </Button>
    </AuthPage>
  )
}

const inviteTitle = (inviterName: string | null) =>
  inviterName
    ? m.auth_invite_title_named({ name: inviterName })
    : m.auth_invite_title()

// SSO_ONLY: the account comes from the first SSO sign-in, which carries the
// invite token. A failure comes back here, so a retry still carries it.
function SsoInvitePage({
  inviterName,
  providers,
}: {
  inviterName: string | null
  providers: SsoProvider[]
}) {
  const { token, error } = Route.useSearch()
  return (
    <AuthPage
      title={inviteTitle(inviterName)}
      subtitle={m.auth_invite_subtitle()}
    >
      {error && (
        <p role="alert" className="mb-4 text-center text-sm text-destructive">
          {error === "account_not_linked"
            ? m.auth_login_sso_only_not_linked()
            : m.auth_login_failed()}
        </p>
      )}
      <SsoButtons
        providers={providers}
        ssoOnly
        inviteToken={token}
        callbackURL="/"
        errorCallbackURL={`/invite?${new URLSearchParams({ token })}`}
      />
    </AuthPage>
  )
}

function RegisterPage({ inviterName }: { inviterName: string | null }) {
  const { token } = Route.useSearch()
  const navigate = useNavigate()

  // registerWithInvite signs the new member in on the same request, so
  // success goes straight to Home — no bounce through /login.
  const { mutateAsync: register } = useMutation({
    mutationFn: registerWithInvite,
    onSuccess: () => navigate({ to: "/" }),
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : m.auth_invite_failed())
    },
  })

  // Credentials only — no name field: members go by their email prefix
  // until they set a display name in Settings (spec §5.12).
  const form = useForm({
    defaultValues: { email: "", password: "", confirmPassword: "" },
    validators: { onSubmit: registerFormSchema },
    onSubmit: async ({ value }) => {
      await register({
        data: {
          token,
          email: value.email,
          password: value.password,
        },
      })
    },
  })

  return (
    <AuthPage
      title={inviteTitle(inviterName)}
      subtitle={m.auth_invite_subtitle()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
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
                placeholder="••••••••••"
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
                placeholder="••••••••••"
                autoComplete="new-password"
                required
              />
            )}
          />
        </FieldGroup>
        <form.Subscribe
          selector={(s) => [s.canSubmit, s.isSubmitting] as const}
        >
          {([canSubmit, isSubmitting]) => (
            <Button type="submit" className="w-full" disabled={!canSubmit}>
              {isSubmitting
                ? m.auth_invite_submitting()
                : m.auth_invite_submit()}
            </Button>
          )}
        </form.Subscribe>
      </form>
    </AuthPage>
  )
}
