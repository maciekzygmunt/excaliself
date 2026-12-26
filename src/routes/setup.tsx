import { useForm } from "@tanstack/react-form"
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { AuthPage } from "@/components/auth-page"
import { FormTextField } from "@/components/form-text-field"
import { SsoButtons } from "@/components/sso-buttons"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { getUserCount, setupAdmin } from "@/features/admin/server"
import {
  serverErrorMessage,
  ssoRedirectErrorMessage,
} from "@/features/auth/errors"
import { setupFieldsSchema } from "@/features/auth/schema"
import { getSignInOptions } from "@/features/auth/server"
import type { SsoProvider } from "@/features/auth/sso"
import { m } from "@/paraglide/messages"

export const Route = createFileRoute("/setup")({
  // Set by Better Auth when an SSO sign-in fails.
  validateSearch: (search: Record<string, unknown>): { error?: string } => ({
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  beforeLoad: async () => {
    const userCount = await getUserCount()
    if (userCount > 0) throw redirect({ to: "/login" })
  },
  loader: () => getSignInOptions(),
  component: SetupPage,
})

function SetupPage() {
  const { ssoOnly, ssoProviders } = Route.useLoaderData()
  return ssoOnly ? <SsoSetup providers={ssoProviders} /> : <PasswordSetup />
}

// SSO_ONLY: the first person to sign in becomes the admin (see auth.ts).
function SsoSetup({ providers }: { providers: SsoProvider[] }) {
  const { error } = Route.useSearch()
  return (
    <AuthPage
      title={m.auth_setup_title()}
      subtitle={m.auth_setup_sso_subtitle()}
    >
      <SsoButtons
        redirectError={error && ssoRedirectErrorMessage(error, true)}
        providers={providers}
        ssoOnly
        callbackURL="/"
        errorCallbackURL="/setup"
      />
    </AuthPage>
  )
}

function PasswordSetup() {
  const navigate = useNavigate()
  const [error, setError] = useState<string>()
  const form = useForm({
    defaultValues: { email: "", password: "" },
    validators: { onSubmit: setupFieldsSchema },
    onSubmit: async ({ value }) => {
      try {
        // Creates the admin account and signs the browser in — the session
        // cookie rides back on this same request.
        await setupAdmin({ data: value })
      } catch (err) {
        setError(serverErrorMessage(err, m.auth_setup_failed()))
        return
      }
      navigate({ to: "/" })
    },
  })

  return (
    <AuthPage title={m.auth_setup_title()} subtitle={m.auth_setup_subtitle()}>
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
                placeholder="admin@company.com"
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
        </FieldGroup>
        <FieldError>{error}</FieldError>
        <form.Subscribe
          selector={(s) => [s.canSubmit, s.isSubmitting] as const}
        >
          {([canSubmit, isSubmitting]) => (
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="mt-2 w-full"
              disabled={!canSubmit}
            >
              {isSubmitting ? m.auth_setup_submitting() : m.auth_setup_submit()}
            </Button>
          )}
        </form.Subscribe>
      </form>
    </AuthPage>
  )
}
