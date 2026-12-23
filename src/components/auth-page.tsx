import type { ReactNode } from "react"
import drafts from "@/assets/auth/drafts.svg"
import draftsPhone from "@/assets/auth/drafts-phone.svg"
import draftsTall from "@/assets/auth/drafts-tall.svg"
import { Mark } from "@/components/identity"
import { useApplyTheme } from "@/hooks/use-theme"

type Props = {
  title: string
  subtitle: string
  children: ReactNode
}

/**
 * The shell of every logged-out page: form on the left, a sheet of logo drafts
 * on the right. On phones the form is a sheet over the drawing.
 */
export function AuthPage({ title, subtitle, children }: Props) {
  // Logged-out pages are always light, regardless of the device's stored
  // choice — the root bootstrap script already forced it before first
  // paint; this covers SPA navigation in from a dark app.
  useApplyTheme("light")
  return (
    <div className="relative flex min-h-dvh bg-background pt-60 md:pt-0">
      <div className="z-10 flex w-full flex-col items-center rounded-t-3xl bg-background px-5 pt-8 pb-10 shadow-[0_0_0_1px_var(--border),0_16px_48px_#0001] md:relative md:w-1/2 md:justify-center md:rounded-none md:px-[clamp(24px,4vw,56px)] md:py-22 md:shadow-none">
        <div className="mb-8 flex w-full max-w-90 items-center gap-[9px] text-[19px] font-semibold leading-6 tracking-[-0.04em] text-foreground md:absolute md:top-9 md:left-9 md:mb-0 md:w-auto">
          <Mark className="h-6 w-auto text-iris" />
          Excaliself
        </div>
        <div className="auth-form w-full max-w-90">
          <h1 className="text-2xl font-semibold leading-[30px] tracking-[-0.03em] text-foreground">
            {title}
          </h1>
          <p className="mt-[5px] mb-8 text-sm text-pretty wrap-anywhere text-muted-foreground">
            {subtitle}
          </p>
          {children}
        </div>
      </div>
      {/* Drawn once with rough.js, the engine behind Excalidraw's style. */}
      <div
        data-auth-panel
        className="canvas-dots absolute inset-x-0 top-0 h-64 overflow-hidden md:relative md:m-4 md:h-auto md:flex-1 md:rounded-3xl"
      >
        <picture>
          <source media="(max-width: 767px)" srcSet={draftsPhone} />
          <source media="(max-aspect-ratio: 1/1)" srcSet={draftsTall} />
          <img
            src={drafts}
            alt=""
            className="absolute inset-0 m-auto size-full object-contain md:size-[90%]"
          />
        </picture>
      </div>
    </div>
  )
}
