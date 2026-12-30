// How many instances ran yesterday, already rounded down by update-server/. 0 means too few to show, null
// means no answer. Runs at build time and in the browser, which caches the answer for an hour.
export const fetchInstances = (): Promise<number | null> =>
  fetch("https://updates.excaliself.com/v1/instances", { signal: AbortSignal.timeout(5000) })
    .then((res) => (res.ok ? res.json() : null))
    .then((body) => (typeof body?.instances === "number" ? body.instances : null))
    .catch(() => null)

export const formatInstances = (count: number) => `${count.toLocaleString("en")}+`
