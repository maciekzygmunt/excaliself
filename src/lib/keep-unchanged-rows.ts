import { replaceEqualDeep } from "@tanstack/react-query"

const isSame = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date
    ? a.getTime() === b.getTime()
    : replaceEqualDeep(a, b) === a

/**
 * `structuralSharing` for a list query whose rows hold Dates. TanStack's own
 * sees every refetched Date as a change, so each poll would hand memoized
 * cards and rows new objects.
 */
export function keepUnchangedRows(previous: unknown, next: unknown): unknown {
  if (!Array.isArray(previous) || !Array.isArray(next)) return next
  type Row = { id: string; [column: string]: unknown }
  const byId = new Map(previous.map((row: Row) => [row.id, row]))
  const rows = next.map((row: Row) => {
    const old = byId.get(row.id)
    if (!old) return row
    const columns = Object.keys(row)
    return columns.length === Object.keys(old).length &&
      columns.every((column) => isSame(old[column], row[column]))
      ? old
      : row
  })
  return rows.length === previous.length &&
    rows.every((row, i) => row === previous[i])
    ? previous
    : rows
}
