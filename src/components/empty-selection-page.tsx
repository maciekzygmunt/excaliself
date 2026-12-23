import type { ReactNode } from "react"

type Props = {
  /** Handwritten line above the title, such as "404". */
  eyebrow?: string
  title: string
  hint?: string
  /** Handwritten inside the empty selection. */
  note?: string
  /** "h2" when the page already has its own h1. */
  heading?: "h1" | "h2"
  children?: ReactNode
}

const HANDLES = [
  "-left-1.25 -top-1.25",
  "-right-1.25 -top-1.25",
  "-left-1.25 -bottom-1.25",
  "-right-1.25 -bottom-1.25",
]

/** A dead end: an Excalidraw selection with nothing in it. Fills its parent. */
export function EmptySelectionPage({
  eyebrow,
  title,
  hint,
  note,
  heading: Heading = "h1",
  children,
}: Props) {
  return (
    <div className="canvas-dots flex flex-1 flex-col items-center justify-center gap-16 px-6 py-16 md:flex-row md:gap-20 lg:gap-28">
      <div className="w-full max-w-105">
        {eyebrow && (
          <p className="mb-2.5 font-hand text-[22px] text-iris">{eyebrow}</p>
        )}
        <Heading className="text-balance text-3xl font-semibold leading-[1.08] tracking-[-0.035em] text-foreground lg:text-[44px]">
          {title}
        </Heading>
        {hint && (
          <p className="mt-4 text-base leading-normal text-muted-foreground">
            {hint}
          </p>
        )}
        {children && <div className="mt-6">{children}</div>}
      </div>
      <div
        aria-hidden="true"
        className="relative grid aspect-[4/3] w-full max-w-105 place-items-center border-[1.5px] border-iris lg:max-w-110"
      >
        {HANDLES.map((position) => (
          <span
            key={position}
            className={`absolute size-2.5 rounded-[2.5px] border-[1.5px] border-iris bg-panel ${position}`}
          />
        ))}
        <span className="absolute -top-7 left-1/2 size-2.5 -translate-x-1/2 rounded-full border-[1.5px] border-iris bg-panel" />
        {note && (
          <p className="px-4 text-center font-hand text-2xl text-iris">
            {note}
          </p>
        )}
      </div>
    </div>
  )
}
