import { EmptySelectionPage } from "@/components/empty-selection-page"
import { Button } from "@/components/ui/button"
import { m } from "@/paraglide/messages"

/** Fills the window when the app itself fails. */
export const AppErrorPage = () => (
  <div className="flex min-h-dvh flex-col">
    <EmptySelectionPage
      title={m.app_error_title()}
      hint={m.app_error_hint()}
      note="?!"
    >
      <Button
        variant="primary"
        size="lg"
        onClick={() => window.location.reload()}
      >
        {m.app_error_reload()}
      </Button>
    </EmptySelectionPage>
  </div>
)
