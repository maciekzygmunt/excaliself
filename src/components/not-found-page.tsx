import { Link } from "@tanstack/react-router"
import { EmptySelectionPage } from "@/components/empty-selection-page"
import { Button } from "@/components/ui/button"
import { m } from "@/paraglide/messages"

/** A wrong address. Fills its parent: the window, or the app beside the sidebar. */
export function NotFoundPage() {
  return (
    <EmptySelectionPage
      eyebrow="404"
      title={m.app_not_found_title()}
      hint={m.app_not_found_hint()}
      note={m.app_nothing_selected()}
    >
      <Button
        render={<Link to="/" />}
        nativeButton={false}
        variant="primary"
        size="lg"
      >
        {m.app_go_home()}
      </Button>
    </EmptySelectionPage>
  )
}
