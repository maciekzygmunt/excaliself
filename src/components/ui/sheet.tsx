import { Dialog as SheetPrimitive } from "@base-ui/react/dialog"
import { XIcon } from "lucide-react"
import type * as React from "react"

import { FocusFallback } from "@/components/ui/focus-fallback"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

function Sheet({ ...props }: SheetPrimitive.Root.Props) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />
}

function SheetPortal({ ...props }: SheetPrimitive.Portal.Props) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />
}

function SheetOverlay({ className, ...props }: SheetPrimitive.Backdrop.Props) {
  return (
    <SheetPrimitive.Backdrop
      data-slot="sheet-overlay"
      // Transition, not animate-in/out: a finished exit keyframe reverts to
      // full opacity while Base UI holds the backdrop mounted until the
      // popup's 200/300ms slide ends, which reads as a blink
      className={cn(
        "transition-opacity duration-300 ease-drawer data-closed:duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0 fixed inset-0 z-50 bg-black/20",
        className,
      )}
      {...props}
    />
  )
}

function SheetContent({
  className,
  children,
  side = "right",
  ...props
}: SheetPrimitive.Popup.Props & {
  side?: "top" | "right" | "bottom" | "left"
}) {
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Popup
        data-slot="sheet-content"
        className={cn(
          // Transition, so closing mid-open continues from where the panel is.
          // With reduced motion it fades instead of sliding.
          "bg-background fixed z-50 flex flex-col gap-4 shadow-sm transition-[translate,opacity] duration-300 ease-drawer data-closed:duration-200 motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:opacity-0",
          side === "right" &&
            "motion-safe:data-starting-style:translate-x-full motion-safe:data-ending-style:translate-x-full inset-y-0 right-0 h-full w-3/4 border-l border-border/60 sm:max-w-sm",
          side === "left" &&
            "motion-safe:data-starting-style:-translate-x-full motion-safe:data-ending-style:-translate-x-full inset-y-0 left-0 h-full w-3/4 border-r border-border/60 sm:max-w-sm",
          side === "top" &&
            "motion-safe:data-starting-style:-translate-y-full motion-safe:data-ending-style:-translate-y-full inset-x-0 top-0 h-auto border-b border-border/60",
          side === "bottom" &&
            "motion-safe:data-starting-style:translate-y-full motion-safe:data-ending-style:translate-y-full inset-x-0 bottom-0 h-auto border-t border-border/60",
          className,
        )}
        {...props}
      >
        <FocusFallback />
        {children}
        <SheetPrimitive.Close className="ring-offset-background focus:ring-ring data-open:bg-secondary touch-target absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none">
          <XIcon className="size-4" />
          <span className="sr-only">{m.dialog_close()}</span>
        </SheetPrimitive.Close>
      </SheetPrimitive.Popup>
    </SheetPortal>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1.5 p-4", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn(
        "text-foreground text-sm font-medium tracking-[-0.01em]",
        className,
      )}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: SheetPrimitive.Description.Props) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn(
        "text-muted-foreground text-[13px] leading-relaxed",
        className,
      )}
      {...props}
    />
  )
}

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
}
