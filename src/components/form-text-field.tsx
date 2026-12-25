import type { AnyFieldApi } from "@tanstack/react-form"
import { Eye, EyeOff } from "lucide-react"
import { type ComponentProps, useState } from "react"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"

type Props = {
  revealable?: boolean
  field: AnyFieldApi
  label: string
} & Omit<
  ComponentProps<typeof Input>,
  "name" | "value" | "onBlur" | "onChange" | "aria-invalid"
>

/** Wraps a TanStack Form field with the project's Input + label + error styling. */
export function FormTextField({ field, label, revealable, ...input }: Props) {
  const [visible, setVisible] = useState(false)
  const Icon = visible ? EyeOff : Eye
  const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid
  // The DOM id defaults to the field name — pass `id` when two forms on one
  // page share a field name, or the label/input wiring silently crosses.
  const id = input.id ?? field.name
  const control = (
    <Input
      {...input}
      type={revealable && visible ? "text" : input.type}
      className={cn(input.className, revealable && "pr-10")}
      id={id}
      name={field.name}
      value={field.state.value}
      onBlur={field.handleBlur}
      onChange={(e) => field.handleChange(e.target.value)}
      aria-invalid={isInvalid}
    />
  )
  return (
    <Field data-invalid={isInvalid}>
      <FieldLabel htmlFor={id} className="text-sm text-muted-foreground">
        {label}
      </FieldLabel>
      {revealable ? (
        <div className="relative">
          {control}
          <button
            type="button"
            aria-label={
              visible ? m.auth_hide_password() : m.auth_show_password()
            }
            aria-controls={id}
            className="touch-target absolute inset-y-0 right-[3px] my-auto grid size-[34px] cursor-pointer place-items-center rounded-[5px] text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-iris"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setVisible((shown) => !shown)}
          >
            <Icon aria-hidden size={17} strokeWidth={1.7} />
          </button>
        </div>
      ) : (
        control
      )}
      {isInvalid && <FieldError errors={field.state.meta.errors} />}
    </Field>
  )
}

export { FieldGroup }
