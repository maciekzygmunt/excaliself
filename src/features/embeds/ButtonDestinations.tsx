import { ArrowRightIcon, MousePointer2Icon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { m } from "@/paraglide/messages"
import { uniqueNames } from "./html"
import { type EmbedLink, LINK_LIMIT } from "./model"
import type { destinations } from "./TargetPicker"

type Control = { key: string; label: string }

export function ButtonDestinations({
  disabled,
  controls,
  targets,
  links,
  assign,
  pick,
}: {
  disabled: boolean
  controls: Control[]
  targets: ReturnType<typeof destinations>
  links: EmbedLink[]
  assign: (key: string, to: string) => void
  pick: (button: Control) => void
}) {
  const [selected, setSelected] = useState<string>()
  const unique = uniqueNames()
  const buttons = controls.map(({ key, label }) => ({
    key,
    label: unique(label),
  }))
  const targetIds = new Set(targets.map((t) => t.element.id))
  const keys = new Set(buttons.map((b) => b.key))
  const assigned = new Map(
    links.filter((l) => keys.has(l.button)).map((l) => [l.button, l.to]),
  )
  // Avoid mounting a full list of destinations for every control on large screens.
  const compact = buttons.length * (targets.length + 1) > 1000
  const visible = compact
    ? [buttons.find((b) => b.key === selected) ?? buttons[0]]
    : buttons
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 border-t border-border pt-3 text-sm">
      <h3 className="font-medium">{m.embed_destinations()}</h3>
      {!buttons.length || (!targets.length && !links.length) ? (
        <p className="text-muted-foreground">
          {!buttons.length ? m.embed_buttons_hint() : m.embed_target_hint()}
        </p>
      ) : (
        <div className="grid max-h-32 grid-cols-1 gap-2 overflow-auto pointer-coarse:py-0.5 pointer-coarse:pr-1">
          {compact && (
            <select
              aria-label={m.embed_button()}
              className="h-8 pointer-coarse:h-10 min-w-0 rounded-md border border-border bg-panel px-2 text-[13px]"
              disabled={disabled}
              value={visible[0].key}
              onChange={(event) => setSelected(event.target.value)}
            >
              {buttons.map((b) => (
                <option key={b.key} value={b.key}>
                  {b.label}
                </option>
              ))}
            </select>
          )}
          {visible.map((button) => {
            const to = assigned.get(button.key) ?? ""
            const unavailable = disabled || (!to && assigned.size >= LINK_LIMIT)
            return (
              <div key={button.key} className="flex items-center gap-2">
                <label className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className="flex-1 truncate text-[13px]"
                    title={button.label}
                  >
                    {button.label}
                  </span>
                  <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground" />
                  <select
                    value={to}
                    className="h-8 pointer-coarse:h-10 min-w-0 flex-1 rounded-md border border-border bg-panel px-2 text-[13px]"
                    disabled={unavailable}
                    onChange={(event) => assign(button.key, event.target.value)}
                  >
                    <option value="">{m.embed_unlinked()}</option>
                    {to && !targetIds.has(to) && (
                      <option disabled value={to}>
                        {m.embed_missing()}
                      </option>
                    )}
                    {targets.map((t) => (
                      <option key={t.element.id} value={t.element.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  size="sm"
                  className="text-[13px] max-lg:size-9 max-lg:px-0"
                  disabled={!targets.length || unavailable}
                  title={m.embed_pick()}
                  aria-label={m.embed_pick_for({
                    button: button.label,
                  })}
                  onClick={() => pick(button)}
                >
                  <MousePointer2Icon />
                  <span className="sr-only lg:not-sr-only">
                    {m.embed_pick()}
                  </span>
                </Button>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
