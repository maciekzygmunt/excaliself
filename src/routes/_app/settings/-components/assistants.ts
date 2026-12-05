// Which AI assistant a connected OAuth app is, and whether the cloud ones can
// reach this instance. Used by the AI assistants settings page.

export type Assistant = "claude" | "chatgpt" | "claude-code" | "other"

/** Claude.ai redirects to its own host; Claude Code registers as "Claude Code (…)". */
export function assistantOf(app: {
  clientName: string
  redirectHost: string
}): Assistant {
  if (app.redirectHost === "claude.ai" || app.redirectHost === "claude.com")
    return "claude"
  if (
    app.redirectHost === "chatgpt.com" ||
    app.redirectHost === "chat.openai.com"
  )
    return "chatgpt"
  if (app.clientName.startsWith("Claude Code")) return "claude-code"
  return "other"
}

const PRIVATE_SUFFIX = /(^|\.)(localhost|local|lan|internal|home\.arpa)$/
// 10/8, 127/8, 169.254/16, 192.168/16, 172.16/12, 100.64/10 (CGNAT, Tailscale)
const PRIVATE_IPV4 =
  /^(10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./

/**
 * Claude.ai and ChatGPT connect from their own servers, so they need public
 * HTTPS with an IPv4 address. A best guess from the origin alone: a public
 * name can still point at a private address.
 */
export function cloudCanReach(origin: string): boolean {
  const { protocol, hostname } = new URL(origin)
  if (protocol !== "https:") return false
  // An IPv6 literal: Claude needs IPv4.
  if (hostname.startsWith("[")) return false
  return !PRIVATE_SUFFIX.test(hostname) && !PRIVATE_IPV4.test(hostname)
}

/** Claude also refuses any port but 443. */
export const claudeCanReach = (origin: string) =>
  cloudCanReach(origin) && new URL(origin).port === ""

// Opens Claude's "Add custom connector" dialog with the name and URL filled in.
export const claudeConnectorLink = (mcpUrl: string) =>
  `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Excaliself&connectorUrl=${encodeURIComponent(mcpUrl)}`

export const CHATGPT_PLUGINS_URL = "https://chatgpt.com/plugins"
