import { type ReactNode, useId } from "react"
import { cn } from "@/lib/utils"

/** A radio group drawn as one switch whose thumb slides to the choice. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  className,
}: {
  label: string
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}) {
  const name = useId()
  const index = options.findIndex((option) => option.value === value)
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "relative grid h-7 shrink-0 pointer-coarse:min-h-12 auto-cols-fr grid-flow-col rounded-md bg-well p-0.5 shadow-well",
        disabled && "opacity-50",
        className,
      )}
    >
      <span
        aria-hidden
        className="absolute inset-y-0.5 left-0.5 rounded-[4px] border border-keycap-border bg-keycap-from shadow-keycap transition-transform duration-200 ease-enter motion-reduce:transition-none"
        style={{
          width: `calc((100% - 4px) / ${options.length})`,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(
            "relative flex items-center justify-center rounded-[4px] px-2.5 text-xs whitespace-nowrap transition-colors duration-150 has-focus-visible:ring-2 has-focus-visible:ring-ring",
            !disabled && "cursor-pointer",
            option.value === value
              ? "font-medium text-foreground"
              : "text-muted-foreground",
            !disabled && option.value !== value && "hover:text-foreground",
          )}
        >
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={option.value === value}
            disabled={disabled}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </div>
  )
}
