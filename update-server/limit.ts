/**
 * Lets each address through `max` times a UTC day, so a simple loop can't
 * inflate the counts. Addresses stay in memory and are dropped the next day.
 */
export function createDailyLimit(max: number) {
  const used = new Map<string, number>()
  let current = ""

  return (day: string, ip: string) => {
    if (day !== current) {
      used.clear()
      current = day
    }
    const key = network(ip)
    const count = used.get(key) ?? 0
    if (count >= max) return false
    used.set(key, count + 1)
    return true
  }
}

/** An IPv6 address becomes its /64, because one machine often owns all of it. */
function network(ip: string) {
  if (!ip.includes(":")) return ip
  const [head = "", tail] = ip.split("::")
  const start = head ? head.split(":") : []
  const end = tail ? tail.split(":") : []
  const zeros = Array<string>(Math.max(0, 8 - start.length - end.length))
  return [...start, ...zeros.fill("0"), ...end].slice(0, 4).join(":")
}
