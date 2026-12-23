import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowUpRight, KeyRound, Plug } from "lucide-react"
import { type ComponentType, useState } from "react"
import { toast } from "sonner"
import { ClaudeLogo, OpenAILogo } from "@/components/brand-logos"
import { clientSpacesLabel } from "@/components/client-spaces"
import { useSharedSpaces } from "@/components/space-label"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import {
  type ConnectedApp,
  connectedAppsQueryOptions,
} from "@/features/oauth/queries"
import { disconnectApp } from "@/features/oauth/server"
import type { SharedSpace } from "@/features/spaces/shared-spaces"
import { useDelayedVisible } from "@/hooks/use-delayed-visible"
import { formatAgo } from "@/lib/relative-time"
import { cn } from "@/lib/utils"
import { m } from "@/paraglide/messages"
import { CopyBox, NewTokenDialog } from "./AccessTokensSection"
import {
  type Assistant,
  assistantOf,
  CHATGPT_PLUGINS_URL,
  claudeCanReach,
  claudeConnectorLink,
  cloudCanReach,
} from "./assistants"

type AssistantInfo = {
  name: () => string
  tagline: () => string
  Logo: ComponentType<{ className?: string }>
  // Connects from its own servers, so it needs public HTTPS.
  cloud: boolean
}

const ASSISTANTS: Record<Assistant, AssistantInfo> = {
  claude: {
    name: () => "Claude",
    tagline: m.settings_assistants_claude_tagline,
    Logo: ClaudeLogo,
    cloud: true,
  },
  chatgpt: {
    name: () => "ChatGPT",
    tagline: m.settings_assistants_chatgpt_tagline,
    Logo: OpenAILogo,
    cloud: true,
  },
  "claude-code": {
    name: () => "Claude Code",
    tagline: m.settings_assistants_claude_code_tagline,
    Logo: ClaudeLogo,
    cloud: false,
  },
  other: {
    name: m.settings_assistants_other_name,
    tagline: m.settings_assistants_other_tagline,
    Logo: Plug,
    cloud: false,
  },
}

const ORDER: Assistant[] = ["claude", "chatgpt", "claude-code", "other"]

// One row per AI assistant, with its OAuth connections. Connect opens the
// steps for that assistant. `origin` is the OAuth issuer's (BASE_URL), not
// the browser's: a LAN alias would fail the resource check.
export function AssistantsSection({ origin }: { origin: string }) {
  const { data: apps, isPending } = useQuery(connectedAppsQueryOptions())
  const showSkeleton = useDelayedVisible(isPending)
  const [open, setOpen] = useState<Assistant | null>(null)
  // Keeps the dialog's content while it fades out.
  const [shown, setShown] = useState<Assistant>("claude")
  const [creatingToken, setCreatingToken] = useState(false)

  const mcpUrl = `${origin}/api/mcp`
  const reaches = (assistant: Assistant) =>
    assistant === "claude"
      ? claudeCanReach(origin)
      : !ASSISTANTS[assistant].cloud || cloudCanReach(origin)

  return (
    <section>
      <div className="mb-4">
        <h2 className="text-sm font-medium text-foreground">
          {m.settings_assistants_title()}
        </h2>
        <p className="text-xs text-muted-foreground">
          {m.settings_assistants_description()}
        </p>
      </div>

      {isPending ? (
        showSkeleton ? (
          <AssistantsSkeleton />
        ) : null
      ) : (
        // A failed first load shows nothing rather than "not connected".
        apps && (
          <AssistantList
            apps={apps}
            reaches={reaches}
            onConnect={(assistant) => {
              setShown(assistant)
              setOpen(assistant)
            }}
          />
        )
      )}

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="sm:max-w-md">
          <ConnectSteps
            assistant={shown}
            mcpUrl={mcpUrl}
            reaches={reaches}
            onCreateToken={() => {
              setOpen(null)
              setCreatingToken(true)
            }}
          />
        </DialogContent>
      </Dialog>
      <NewTokenDialog open={creatingToken} onOpenChange={setCreatingToken} />
    </section>
  )
}

function AssistantList({
  apps,
  reaches,
  onConnect,
}: {
  apps: ConnectedApp[]
  reaches: (assistant: Assistant) => boolean
  onConnect: (assistant: Assistant) => void
}) {
  const queryClient = useQueryClient()
  const sharedSpaces = useSharedSpaces()
  const appsKey = connectedAppsQueryOptions().queryKey
  const { mutate: disconnect } = useMutation({
    mutationFn: disconnectApp,
    onMutate: async ({ data }) => {
      await queryClient.cancelQueries({ queryKey: appsKey })
      queryClient.setQueryData<ConnectedApp[]>(appsKey, (list) =>
        list?.filter((app) => app.id !== data.id),
      )
    },
    onError: () => toast.error(m.settings_apps_disconnect_failed()),
    onSettled: () => queryClient.invalidateQueries({ queryKey: appsKey }),
  })
  // The negative margin cancels the ghost padding, so the label lines up
  // with the edge of the Connect buttons.
  const disconnectButton = (app: ConnectedApp, small?: boolean) => (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        "shrink-0 text-muted-foreground hover:text-destructive",
        small ? "-mr-2 h-7 px-2 text-xs" : "-mr-3",
      )}
      onClick={() => disconnect({ data: { id: app.id } })}
    >
      {m.settings_apps_disconnect()}
    </Button>
  )

  return (
    <ul className="flex flex-col divide-y divide-border/60 rounded-xl border border-border/60 animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      {ORDER.map((id) => {
        const { name, tagline, Logo } = ASSISTANTS[id]
        const connected = apps.filter((app) => assistantOf(app) === id)
        // One connection folds into the row; more, or any "other" app,
        // list under it with their own names.
        const single = id !== "other" && connected.length === 1
        const only = single ? connected[0] : undefined
        return (
          <li key={id}>
            <div className="flex items-center gap-3 px-4 py-3.5">
              <Logo className="h-5 w-5 shrink-0 text-foreground" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {name()}
                  </span>
                  {id !== "other" && connected.length > 0 && (
                    <span className="rounded-full bg-live-muted px-1.5 py-px text-[10px] font-medium text-live">
                      {m.settings_assistants_connected()}
                    </span>
                  )}
                </div>
                {/* Server and client can straddle a minute boundary */}
                <p
                  suppressHydrationWarning
                  className="break-words text-xs text-muted-foreground"
                >
                  {only
                    ? usage(only, sharedSpaces)
                    : !reaches(id) && connected.length === 0
                      ? m.settings_assistants_unreachable_short()
                      : tagline()}
                </p>
              </div>
              {only ? (
                disconnectButton(only)
              ) : (
                <Button size="sm" onClick={() => onConnect(id)}>
                  {id === "other"
                    ? m.settings_assistants_set_up()
                    : m.settings_assistants_connect()}
                </Button>
              )}
            </div>
            {!single && connected.length > 0 && (
              <ul className="-mt-2 flex flex-col pb-2.5 pl-12 pr-4">
                {connected.map((app) => (
                  <li key={app.id} className="flex items-center gap-3 py-1">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="truncate text-foreground">
                          {app.clientName}
                        </span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {app.redirectHost}
                        </span>
                      </div>
                      <p
                        suppressHydrationWarning
                        className="break-words text-[11px] text-muted-foreground"
                      >
                        {usage(app, sharedSpaces)}
                      </p>
                    </div>
                    {disconnectButton(app, true)}
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}

const usage = (app: ConnectedApp, sharedSpaces: SharedSpace[]) =>
  `${clientSpacesLabel(app.spaceIds, sharedSpaces)} · ${m.settings_apps_connected({ ago: formatAgo(app.createdAt) })} · ${
    app.lastUsedAt
      ? m.settings_last_used({ ago: formatAgo(app.lastUsedAt) })
      : m.settings_never_used()
  }`

function ConnectSteps({
  assistant,
  mcpUrl,
  reaches,
  onCreateToken,
}: {
  assistant: Assistant
  mcpUrl: string
  reaches: (assistant: Assistant) => boolean
  onCreateToken: () => void
}) {
  const { name, Logo } = ASSISTANTS[assistant]
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Logo className="h-4 w-4 shrink-0" />
          {assistant === "other"
            ? m.settings_assistants_other_title()
            : m.settings_assistants_connect_title({ name: name() })}
        </DialogTitle>
        <DialogDescription>
          {m.settings_assistants_dialog_description()}
        </DialogDescription>
      </DialogHeader>
      {!reaches(assistant) ? (
        <div className="grid gap-1.5 rounded-md bg-well px-3 py-2.5 text-xs text-muted-foreground shadow-well">
          <p className="font-medium text-foreground">
            {m.settings_assistants_unreachable_title({ name: name() })}
          </p>
          <p>{m.settings_assistants_unreachable_body({ name: name() })}</p>
        </div>
      ) : assistant === "claude" ? (
        <>
          <Steps
            items={[
              m.settings_assistants_claude_step_1(),
              m.settings_assistants_claude_step_2(),
              m.settings_assistants_claude_step_3(),
            ]}
          />
          <div>
            <a
              href={claudeConnectorLink(mcpUrl)}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "primary", size: "sm" })}
            >
              <ClaudeLogo className="h-3.5 w-3.5 fill-current" />
              {m.settings_assistants_claude_add()}
              <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
            </a>
          </div>
        </>
      ) : assistant === "chatgpt" ? (
        <>
          <Steps
            items={[
              m.settings_assistants_chatgpt_step_1(),
              m.settings_assistants_chatgpt_step_2(),
              m.settings_assistants_chatgpt_step_3(),
            ]}
          />
          <CopyBox label={m.settings_assistants_url_label()} value={mcpUrl} />
          <div>
            <a
              href={CHATGPT_PLUGINS_URL}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "primary", size: "sm" })}
            >
              <OpenAILogo className="h-3.5 w-3.5" />
              {m.settings_assistants_chatgpt_open()}
              <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
            </a>
          </div>
        </>
      ) : assistant === "claude-code" ? (
        <>
          <Steps
            items={[
              m.settings_assistants_claude_code_step_1(),
              m.settings_assistants_claude_code_step_2(),
            ]}
          />
          <CopyBox
            label={m.settings_assistants_command_label()}
            value={`claude mcp add --transport http excaliself ${mcpUrl}`}
          />
        </>
      ) : (
        <>
          <p className="text-sm text-foreground">
            {m.settings_assistants_other_body()}
          </p>
          <CopyBox label={m.settings_assistants_url_label()} value={mcpUrl} />
          <div>
            <Button variant="outline" size="sm" onClick={onCreateToken}>
              <KeyRound className="h-3.5 w-3.5" />
              {m.settings_tokens_new_title()}
            </Button>
          </div>
        </>
      )}
    </>
  )
}

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="grid gap-1.5">
      {items.map((item, index) => (
        <li key={item} className="flex gap-2.5 text-sm text-foreground">
          <span className="mt-px font-mono text-xs tabular-nums text-muted-foreground">
            {index + 1}
          </span>
          <span>{item}</span>
        </li>
      ))}
    </ol>
  )
}

// Mirrors the loaded layout: four assistant rows.
function AssistantsSkeleton() {
  return (
    <div className="flex flex-col divide-y divide-border/60 rounded-xl border border-border/60">
      {ORDER.map((id) => (
        <div key={id} className="flex items-center gap-3 px-4 py-3.5">
          <Skeleton className="h-5 w-5 rounded-full motion-reduce:animate-none" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-28 motion-reduce:animate-none" />
            <Skeleton className="h-3 w-44 motion-reduce:animate-none" />
          </div>
        </div>
      ))}
    </div>
  )
}
