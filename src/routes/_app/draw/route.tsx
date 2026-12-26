import { createFileRoute, Outlet, useParams } from "@tanstack/react-router"

// Keyed, so the drawing you leave is gone once the next one shows its loading
// screen. Without it React only hides the old editor, which then still guards
// its unsaved edits and catches keys.
export const Route = createFileRoute("/_app/draw")({
  // In the main bundle: a chunk of its own would hold up that loading screen,
  // and can't load offline.
  codeSplitGroupings: [],
  component: function DrawLayout() {
    const { id } = useParams({ strict: false })
    return <Outlet key={id} />
  },
})
