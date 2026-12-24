import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { api } from "../../../api-client/server"
import { useAuth } from "../../../providers/AuthProvider"

type Stats = {
  metric: string
  area: string
  n: number
  mean: number
  p75: number
  p95: number
}
type Limit = { metric: string; warning: number; critical: number }
type Sample = { metric: string; at: string; value: number; release: string }
interface Report {
  current: Stats[]
  previous: Stats[]
  latest: Sample[]
  deploys: Sample[]
  limits: Limit[]
  incidents: {
    id: string
    metric: string
    detail: string
    opened: string
    closed: string | null
  }[]
  history: { metric: string; bucket: string; mean: number }[]
  approximate: boolean
  mail:{created_at:string;state:string;delivery_state:string|null;source_key:string;performance_message:string}[]
}
const tabs = [
  "Overview",
  "Website Speed",
  "Supabase",
  "App Performance",
  "Deployments",
  "Incidents",
]
const card = "rounded-xl border border-white/10 bg-[#121c2e] p-4"
const control =
  "rounded-lg bg-[#1a273d] px-3 py-2 text-sm text-white border border-white/10"
const labels: Record<string, string> = {
  cpu: "CPU utilization",
  website: "Website uptime",
  backend: "API uptime",
  api: "API p95",
  errors: "API error rate",
  ready: "Screen ready p75",
  server: "Server p95",
  siteTime: "HTML + entry JS",
  backendTime: "Health response",
  deployment: "Successful builds",
  deploySeconds: "Build time",
  bundleKB: "Entry JS",
  labLCP: "Lab LCP",
  lighthouse: "Lighthouse",
  dbMB: "Database size",
  storageMB: "Stored files",
  connections: "DB connections",
  downtime: "Downtime",
}
const percent = ["website", "backend", "deployment"]
const value = (s?: Stats) =>
  !s
    ? undefined
    : percent.includes(s.metric)
      ? 100 * s.mean
      : ["api", "server"].includes(s.metric)
        ? s.p95
        : ["LCP", "INP", "CLS", "TTFB", "ready"].includes(s.metric)
          ? s.p75
          : s.mean
const fmt = (k: string, v?: number) =>
  v == null
    ? "—"
    : v.toLocaleString(undefined, {
        maximumFractionDigits: k === "CLS" ? 3 : 2,
      }) +
      (percent.includes(k) || k === "errors" || k === "cpu"
        ? "%"
        : k.endsWith("MB")
          ? " MB"
          : k === "bundleKB"
            ? " KB"
            : k === "deploySeconds"
              ? " s"
              : ["CLS", "lighthouse", "connections"].includes(k)
                ? ""
                : " ms")
const date = (s: string) => new Date(s).toLocaleString()
export default function PerformanceAdmin() {
  const { currentUser } = useAuth()
  const [tab, setTab] = useState(0),
    [days, period] = useState(7),
    [device, filter] = useState(""),
    [trend, plot] = useState("api"),
    [feedback, notify] = useState(""),
    [sendingTest, setSendingTest] = useState(false)
  const q = useQuery({
    queryKey: ["performance", currentUser?.id, days, device],
    enabled: currentUser?.platformRole === "superadmin",
    queryFn: () =>
      api<Report>(
        "/admin/performance/report?days=" + days + "&device=" + device,
      ),
    refetchInterval: 60000,
    gcTime: 0,
  })
  const data = q.data
  if (!data)
    return (
      <div className={card + " text-white"}>
        {q.isError ? "Performance data unavailable." : "Loading performance…"}{" "}
        <button className={control} onClick={() => q.refetch()}>
          Refresh
        </button>
      </div>
    )
  const active = data.incidents.filter((i) => !i.closed)
  const latestMail = data.mail[0]
  const last = (k: string) => data.latest.find((r) => r.metric === k)
  const points = data.history.filter((p) => p.metric === trend)
  const max = Math.max(0.001, ...points.map((p) => p.mean))
  const stale =
    !last("website") || Date.now() - Date.parse(last("website")!.at) > 3600000
  function tiles(keys: string[]) {
    return (
      <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-3">
        {keys.map((k) => {
          const row = data!.current.find(
              (s) => s.metric === k && s.area === "all",
            ),
            v = value(row)
          const old = value(
            data!.previous.find((s) => s.metric === k && s.area === "all"),
          )
          const lim = data!.limits.find(
            (l) =>
              l.metric ===
              (["website", "backend"].includes(k) ? "downtime" : k),
          )
          const risk = v == null ? null : percent.includes(k) ? 100 - v : v
          const color =
            risk === null || !lim
              ? "text-slate-300"
              : risk > lim.critical
                ? "text-rose-300"
                : risk > lim.warning
                  ? "text-amber-300"
                  : "text-emerald-300"
          return (
            <div key={k} className={card}>
              <div className="text-xs text-slate-300">{labels[k] || k}</div>
              <strong className={"block py-2 text-xl " + color}>
                {fmt(k, v)}
              </strong>
              <div className="text-xs text-slate-400">
                {row?.n || 0} samples · Previous {fmt(k, old)}
              </div>
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <div className="space-y-4 text-sm text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">System Performance</h1>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Period"
            className={control}
            value={days}
            onChange={(e) => period(+e.target.value)}
          >
            {[1, 7, 30, 90].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "Today (UTC)" : n + " days"}
              </option>
            ))}
          </select>
          <select
            aria-label="Platform"
            className={control}
            value={device}
            onChange={(e) => filter(e.target.value)}
          >
            <option value="">All platforms</option>
            <option value="mobile">Mobile browser</option>
            <option value="desktop">Desktop browser</option>
            <option value="ios">iOS app</option>
          </select>
          <button className={control} onClick={() => q.refetch()}>
            Refresh
          </button>
          <button disabled={sendingTest} className={control} onClick={async()=>{
            setSendingTest(true)
            notify("Queueing test email…")
            try {
              await api("/admin/performance/test-alert",{method:"POST",body:"{}"})
              notify("Test alert queued. Delivery status refreshes every minute.")
              await q.refetch()
            } catch { notify("Could not queue test alert.") }
            finally { setSendingTest(false) }
          }}>Send test alert</button>
        </div>
      </header>
      <p aria-live="polite" className="text-xs text-slate-300">
        {feedback}{latestMail && <> · Last email {latestMail.source_key?.includes(":test:") ? "test" : "alert"} {latestMail.delivery_state || latestMail.state} · {date(latestMail.created_at)}</>}
      </p>
      <button
        className={
          "w-full text-left " +
          card +
          " " +
          (q.isError || active.length
            ? "text-rose-300"
            : stale
              ? "text-slate-300"
              : "text-emerald-300")
        }
        onClick={() => setTab(5)}
      >
        {q.isError
          ? "Refresh failed · showing older data"
          : active.length
            ? active.length + " open incidents"
            : stale
              ? "Awaiting a recent GitHub check"
              : "No open incidents"}{" "}
        · Last website check {last("website") ? date(last("website")!.at) : "—"}
      </button>
      <nav className="flex flex-wrap gap-2">
        {tabs.map((t, i) => (
          <button
            key={t}
            aria-pressed={tab === i}
            className={control + (tab === i ? " ring-1 ring-amber-300" : "")}
            onClick={() => setTab(i)}
          >
            {t}
          </button>
        ))}
      </nav>
      {tab === 0 &&
        tiles(["website", "backend", "api", "errors", "ready", "deployment"])}
      {tab === 1 && (
        <>
          {tiles(["LCP", "INP", "CLS", "TTFB", "siteTime", "bundleKB"])}
          <p>
            Web Vitals use the 75th percentile on supported browsers. External
            checks include the HTML and entry script.
          </p>
        </>
      )}
      {tab === 2 && (
        <>
          {tiles([
            "cpu",
            "backend",
            "api",
            "server",
            "backendTime",
            "errors",
            "dbMB",
            "storageMB",
          ])}
          <div className={card}>
            {["dbMB", "storageMB", "connections"].map((k) => (
              <p key={k} className="flex justify-between py-2">
                {labels[k]}
                <strong>{fmt(k, last(k)?.value)}</strong>
              </p>
            ))}
            <p className="text-slate-400">
              CPU requires two supported samples. Database and file warnings use
              adjustable 500 MB and 1,000 MB budgets, independent of billing.
              Verify actual plan allowances in{" "}
              <a
                className="underline"
                href="https://supabase.com/dashboard/project/jbtlmdrmysrgvdpbveyu/reports"
                target="_blank"
                rel="noreferrer"
              >
                Supabase reports ↗
              </a>
            </p>
          </div>
        </>
      )}
      {tab === 3 && (
        <section className={card}>
          <h2 className="font-bold">Feature timings · slowest first</h2>
          {data.current
            .filter(
              (s) =>
                s.area !== "all" &&
                ["ready", "api", "server"].includes(s.metric),
            )
            .sort((a, b) => value(b)! - value(a)!)
            .map((s) => (
              <div
                key={s.area + s.metric}
                className="flex justify-between gap-2 border-b border-white/10 py-3"
              >
                <span>
                  {s.area} · {labels[s.metric]} ({s.n})
                </span>
                <strong>{fmt(s.metric, value(s))}</strong>
              </div>
            ))}
          {!data.current.some((s) => s.metric === "api") &&
            "Waiting for member requests."}
        </section>
      )}
      {tab === 4 && (
        <>
          {tiles([
            "deployment",
            "deploySeconds",
            "bundleKB",
            "lighthouse",
            "labLCP",
          ])}
          <div className={card}>
            <a
              href="https://github.com/lukesdyer01/fmciAPP/actions"
              className="underline"
            >
              GitHub Actions ↗
            </a>
            {data.deploys
              .filter((r) => r.metric !== "bundleKB")
              .map((s, i) => (
                <p key={i} className="border-b border-white/10 py-3">
                  {date(s.at)} · {s.release.slice(0, 7)} ·{" "}
                  {s.metric === "deployment"
                    ? s.value
                      ? "Deployment succeeded"
                      : "Deployment failed"
                    : labels[s.metric] + " " + fmt(s.metric, s.value)}
                </p>
              ))}
          </div>
        </>
      )}
      {tab === 5 && (
        <section className={card}>
          {!data.incidents.length && "No recorded incidents in this period."}
          {data.incidents.map((i) => (
            <div key={i.id} className="border-b border-white/10 py-3">
              <strong
                className={i.closed ? "text-emerald-300" : "text-rose-300"}
              >
                {i.closed ? "Resolved" : "Open"} · {i.detail}
              </strong>
              <p>
                {date(i.opened)} — {i.closed ? date(i.closed) : "ongoing"} ·{" "}
                {Math.ceil(
                  ((i.closed ? Date.parse(i.closed) : Date.now()) -
                    Date.parse(i.opened)) /
                    60000,
                )}{" "}
                min
              </p>
            </div>
          ))}
        </section>
      )}
      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">
            {days === 1 ? "Hourly" : "Daily"} averages
          </h2>
          <select
            className={control}
            aria-label="Trend"
            value={trend}
            onChange={(e) => plot(e.target.value)}
          >
            {[
              "api",
              "server",
              "ready",
              "siteTime",
              "backendTime",
              "LCP",
              "errors",
              "storageMB",
              "website",
              "backend",
            ].map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </div>
        {points.length ? (
          <>
            <div className="mt-3 flex h-32 items-end gap-1">
              {points.map((p) => (
                <div
                  key={p.bucket}
                  title={
                    date(p.bucket) +
                    " · " +
                    fmt(trend, p.mean * (percent.includes(trend) ? 100 : 1))
                  }
                  className="min-w-0 flex-1 rounded-t bg-sky-400"
                  style={{ height: Math.max(1, (p.mean / max) * 100) + "%" }}
                />
              ))}
            </div>
            <div className="flex justify-between text-xs">
              <span>{date(points[0].bucket)}</span>
              <span>{date(points[points.length - 1].bucket)}</span>
            </div>
          </>
        ) : (
          <p className="mt-3 text-slate-400">
            History appears after the next hourly aggregation.
          </p>
        )}
      </section>
      <p className="text-xs text-slate-400">
        Uptime is the percentage of successful checks. External probes are
        independent of the platform filter.{" "}
        {data.approximate
          ? "Older percentiles are estimates from daily summaries."
          : ""}
      </p>
      <details className={card}>
        <summary>Warning and critical thresholds</summary>
        <p>
          Database and stored file budgets are in MB. Milliseconds except CLS
          (score), CPU, errors and downtime (%). Critical member alerts require
          20 samples in five minutes.
        </p>
        {data.limits
          .filter((l) => l.metric !== "storage")
          .map((l) => (
            <form
              key={l.metric}
              className="flex flex-wrap items-center gap-2 py-2"
              onSubmit={async (e) => {
                e.preventDefault()
                const f = new FormData(e.currentTarget)
                try {
                  await api("/admin/performance/limits", {
                    method: "PUT",
                    body: JSON.stringify({
                      metric: l.metric,
                      warning: Number(f.get("warning")),
                      critical: Number(f.get("critical")),
                    }),
                  })
                  await q.refetch()
                  notify("Saved " + l.metric)
                } catch {
                  notify("Check thresholds. Critical must exceed warning.")
                }
              }}
            >
              <span className="w-32">{labels[l.metric] || l.metric}</span>
              {(["warning", "critical"] as const).map((k) => (
                <input
                  key={k}
                  aria-label={l.metric + " " + k}
                  className={control + " w-24"}
                  type="number"
                  step="any"
                  min="0.001"
                  required
                  name={k}
                  defaultValue={l[k]}
                />
              ))}
              <button className={control}>Save</button>
            </form>
          ))}
        <p role="status">{feedback}</p>
      </details>
    </div>
  )
}
