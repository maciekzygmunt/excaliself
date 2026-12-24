import * as React from "react"

const MOBILE_QUERY = "(max-width: 767px)"

/** Also a phone on its side, by Excalidraw's own rule for its phone layout. */
export const PHONE_CANVAS_QUERY = `${MOBILE_QUERY}, (max-width: 999px) and (max-height: 499px)`

export function useIsMobile(query = MOBILE_QUERY) {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    const mql = window.matchMedia(query)
    const onChange = () => setIsMobile(mql.matches)
    mql.addEventListener("change", onChange)
    onChange()
    return () => mql.removeEventListener("change", onChange)
  }, [query])

  return !!isMobile
}
