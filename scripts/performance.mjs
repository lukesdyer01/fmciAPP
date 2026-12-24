import { readFileSync } from "node:fs"
const site = "https://fmci.network/"
const base =
  "https://jbtlmdrmysrgvdpbveyu.supabase.co/functions/v1/dynamic-endpoint/"
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"))
const run = event.workflow_run
const release = run?.head_sha || process.env.GITHUB_SHA
const results = []
function add(metric, value) {
  if (Number.isFinite(value)) results.push({ metric, value, release })
}
async function check(url, name) {
  for (let i = 0; i < 2; i++) {
    try {
      const start = performance.now()
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
      const body = await res.text()
      if (!res.ok) throw Error("HTTP " + res.status)
      if (name === "website") {
        const asset = body.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1]
        if (!asset) throw Error("Missing entry bundle")
        const script = await fetch(new URL(asset, site), {
          signal: AbortSignal.timeout(10000),
        })
        if (
          !script.ok ||
          !script.headers.get("content-type")?.includes("javascript")
        )
          throw Error("Entry bundle unavailable")
        add("bundleKB", (await script.arrayBuffer()).byteLength / 1024)
      } else if (JSON.parse(body).status !== "ok") throw Error("Unhealthy")
      add(
        name === "website" ? "siteTime" : "backendTime",
        Math.round(performance.now() - start),
      )
      add(name, 1)
      return
    } catch (err) {
      console.error(name, err.message)
      if (!i) await new Promise((done) => setTimeout(done, 10000))
    }
  }
  add(name, 0)
  process.exitCode = 1
}
if (process.argv[2] === "audit") {
  const audit = JSON.parse(readFileSync("audit.json", "utf8"))
  add("lighthouse", 100 * audit.categories.performance.score)
  add("labLCP", audit.audits["largest-contentful-paint"].numericValue)
} else {
  if (run) {
    add("deployment", Number(run.conclusion === "success"))
    add(
      "deploySeconds",
      (Date.parse(run.updated_at) - Date.parse(run.created_at)) / 1000,
    )
  }
  await Promise.all([check(site, "website"), check(base + "health", "backend")])
}
console.log(results)
if (!process.env.PROBE_KEY) throw Error("Missing probe secret")
const res = await fetch(base + "performance/probe", {
  method: "POST",
  redirect: "error",
  signal: AbortSignal.timeout(15000),
  headers: {
    "Content-Type": "application/json",
    "x-probe-key": process.env.PROBE_KEY,
  },
  body: JSON.stringify(results),
})
if (!res.ok) throw Error("Unable to report results: " + res.status)
