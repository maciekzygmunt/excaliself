// Prints the counts: `node stats.ts`, in the container's terminal.

import { openChecks } from "./checks.ts"

const checks = openChecks(process.env.DATABASE_PATH ?? "checks.db")
const days = checks.days(30)

console.log(`Instances ever counted: ${checks.total()}`)
console.log("\nActive instances per day (UTC). Today is still filling up.")
console.table(days)
// Yesterday, because today is not complete.
const day = days[1]?.day
if (day) {
  console.log(`\nVersions on ${day}`)
  console.table(checks.versions(day))
}
checks.close()
