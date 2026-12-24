export const MAX_INVITES = 200
export const MAX_INVITE_LABEL = 120

/**
 * Who the links are for, from a pasted list: one name or email per line.
 * Blank and repeated lines are dropped. Inner tabs and spaces become one space.
 */
export function parseInviteLabels(text: string): string[] {
  const labels = new Map<string, string>()
  for (const line of text.split(/[\r\n]+/)) {
    const label = line.trim().replace(/\s+/g, " ")
    const key = label.toLowerCase()
    if (label && !labels.has(key)) labels.set(key, label)
  }
  return [...labels.values()]
}
