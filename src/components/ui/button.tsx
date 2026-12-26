import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/** The Etched keycap surface: crisp edge, vertical gradient, inner
 * top-light; active deepens the gradient instead of dimming. */
const KEYCAP_SURFACE =
  "border border-keycap-border bg-gradient-to-b from-keycap-from to-keycap-to text-foreground shadow-keycap hover:border-keycap-border-hover active:to-keycap-to-active"

/** The full keycap recipe for chrome buttons composed outside <Button>
 * (sidebar CTA, user card, reopen toggle). Kept beside the button variants
 * so the recipe lives in one place. */
export const KEYCAP_CLASS = `rounded-md ${KEYCAP_SURFACE} transition-[border-color,scale] duration-150 active:scale-[0.98]`

const buttonVariants = cva(
  "touch-target inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/30 focus-visible:ring-[2px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default: KEYCAP_SURFACE,
        // A confirm's main action. Light-theme iris in both themes: white
        // text on the dark-theme iris is too low contrast.
        primary:
          "border border-[#5f56b8] bg-gradient-to-b from-[#6f66c9] to-[#6f66c9] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_1px_2px_rgba(0,0,0,0.12)] hover:to-[#645bbd] active:to-[#5f56b8]",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",
        outline:
          "border border-border bg-transparent shadow-none hover:bg-accent hover:text-accent-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        // No visible edges, so on touch it can be wider without looking bigger.
        ghost:
          "hover:bg-accent hover:text-accent-foreground pointer-coarse:min-w-11",
        link: "text-foreground underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
