import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { api } from "../../../api-client/server"
import {
  summarize,
  rate,
  type Report,
  type Person,
} from "../../../lib/frictionReport"
import { useAuth } from "../../../providers/AuthProvider"

const day = 86400000
const panel = "rounded-xl border border-white/10 bg-[#111827] p-4"
const input =
  "rounded-lg border border-white/20 bg-[#101828] px-3 py-2 text-sm text-white"
const button =
  "rounded-lg border border-white/20 px-3 py-2 text-sm hover:bg-white/10"
const time = (at: string) => new Date(at).toLocaleString()
export function useFriction(days: number, enabled = true) {
  const { currentUser } = useAuth()
  return useQuery({
    queryKey: ["friction", currentUser?.id, days],
    enabled: enabled && currentUser?.platformRole === "superadmin",
    queryFn: () => api<Report>("/admin/friction/report?days=" + days),
    refetchInterval: 30000,
    staleTime: 20000,
    gcTime: 0,
  })
}
export default function FrictionAdmin({
  open,
}: {
  open: (id: string) => void
}) {
  const [days, period] = useState(7),
    [platform, device] = useState(""),
    [area, scope] = useState(""),
    [search, find] = useState(""),
    [uid, select] = useState(""),
    [error, warn] = useState("")
  const query = useFriction(days)
  const data = query.data
  if (!data)
    return (
      <div className={panel}>
        {query.isError ? "Unable to load friction data." : "Loading activity…"}{" "}
        <button onClick={() => query.refetch()}>Refresh</button>
      </div>
    )
  const now = Date.now() + 1
  const today = new Date().setHours(0, 0, 0, 0)
  const start = days === 1 ? today : now - days * day
  const report = summarize(data, start, now, platform, area)
  const prior =
    days === 90
      ? null
      : summarize(data, start - (now - start), start, platform, area)
  const member = data.members.find((m) => m.uid === uid)
  const matches = (m: Person) =>
    m.name.toLowerCase().includes(search.toLowerCase())
  async function review(id: number, status: string) {
    warn("")
    try {
      await api("/admin/friction/review", {
        method: "POST",
        body: JSON.stringify({ id, status }),
      })
      await query.refetch()
    } catch {
      warn("Could not update review. Please retry.")
    }
  }
  const timeline = [
    ...data.events
      .filter((e) => e.uid === uid && Date.parse(e.at) >= start)
      .map((e) => ({
        at: e.at,
        label: [
          e.area,
          e.action,
          e.outcome,
          e.platform,
          e.ms ? e.ms + "ms" : "",
        ].join(" "),
      })),
    ...data.mail
      .filter((m) => m.recipient_id === uid && Date.parse(m.due_at) >= start)
      .map((m) => ({
        at: m.due_at,
        label: m.source_key + " · " + m.delivery_state,
      })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  return (
    <div className="space-y-4 text-sm text-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-white">User Friction</h1>
        <button className={button} onClick={() => query.refetch()}>
          Refresh · {new Date(query.dataUpdatedAt).toLocaleTimeString()}
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Reporting period"
          className={input}
          value={days}
          onChange={(e) => period(+e.target.value)}
        >
          {[1, 7, 30, 90].map((n) => (
            <option key={n} value={n}>
              {n === 1 ? "Today" : n + " days"}
            </option>
          ))}
        </select>
        <select
          aria-label="Platform"
          className={input}
          value={platform}
          onChange={(e) => device(e.target.value)}
        >
          <option value="">All platforms</option>
          <option value="web">Web</option>
          <option value="ios">iOS app</option>
        </select>
        <select
          aria-label="Area"
          className={input}
          value={area}
          onChange={(e) => scope(e.target.value)}
        >
          <option value="">All areas</option>
          {[...new Set(data.events.map((e) => e.area))].sort().map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </div>
      {(query.isError || data.limited || error) && (
        <p role="alert" className="text-amber-300">
          {error ||
            (data.limited
              ? "Limited to the latest 20,000 events."
              : "Refresh failed. Showing last available results.")}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          "Members with signals",
          "Failed actions",
          "Onboarding completion",
          "Incomplete 24h+",
          "Average setup time",
          "Failures followed by success",
          "Slow loads (>3s)",
        ].map((label, i) => (
          <div key={label} className={panel}>
            <div className="text-xs text-slate-300">{label}</div>
            <strong className="block text-2xl text-white">
              {report.metrics[i]}
            </strong>
            {prior && ![2, 3].includes(i) && (
              <small>Previous {prior.metrics[i]}</small>
            )}
          </div>
        ))}
      </div>
      <section className={panel}>
        <h2 className="mb-2 font-bold">Alerts · {report.alerts.length}</h2>
        {report.alerts.map((a) => (
          <p
            key={a}
            className={
              a.startsWith("Critical") ? "text-rose-300" : "text-amber-300"
            }
          >
            {a}
          </p>
        ))}
        {!report.alerts.length && "No alert thresholds reached."}
      </section>
      <section className={panel}>
        <h2 className="mb-3 font-bold">Friction hotspots</h2>
        {report.hotspots.map((g) => (
          <div
            key={g.key}
            className="flex flex-wrap justify-between gap-2 border-t border-white/10 py-2"
          >
            <strong>{g.key}</strong>
            <span>
              {g.count} members · {g.failures} failures / {g.attempts} attempts
              ({rate(g.failures, g.attempts)}) · {g.slow} slow · {g.signals}{" "}
              signals
            </span>
          </div>
        ))}
        {!report.hotspots.length && "No signals recorded for these filters."}
        <p className="mt-2 text-xs text-slate-400">
          Repeated taps, quick returns and empty searches are clues. Anonymous
          authentication failures have no member or success counts.
        </p>
      </section>
      <section className={panel}>
        <h2 className="font-bold">
          Onboarding · {report.cohort.length} accounts confirmed in this period
        </h2>
        <p className="mb-3 text-xs text-slate-400">
          Current completion for this cohort across all areas. Step history
          begins with tracking. Platform filters require an observed setup
          event.
        </p>
        {["Profile", "Ministry", "Contact", "Five-fold roles", "Gifts"].map(
          (label, i) => (
            <div key={label} className="flex items-center gap-3 py-1">
              <span className="w-28">
                {i + 1}. {label}
              </span>
              <div className="h-2 flex-1 rounded bg-white/10">
                <div
                  className="h-full rounded bg-sky-400"
                  style={{
                    width:
                      rate(report.funnel[i], report.cohort.length) === "—"
                        ? 0
                        : rate(report.funnel[i], report.cohort.length),
                  }}
                />
              </div>
              {report.funnel[i]} <small>{report.stepSeconds[i]}</small>
            </div>
          ),
        )}
        <p className="mt-3">
          {report.complete.length} complete ·{" "}
          {report.saves.filter((e) => e.action === "finish").length} observed
          finishes · {report.saves.filter((e) => e.action === "skip").length}{" "}
          observed skips
        </p>
      </section>
      <section className={panel}>
        <h2 className="mb-3 font-bold">Members needing assistance</h2>
        <input
          className={input}
          placeholder="Search members"
          aria-label="Search members"
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        {report.stuck.filter(matches).map((m) => (
          <button
            key={m.uid}
            onClick={() => select(m.uid)}
            className="block py-3 text-amber-300"
          >
            {m.name} · incomplete for{" "}
            {Math.floor((now - Date.parse(m.at)) / 3600000)}h ·{" "}
            {data.events.find((e) => e.uid === m.uid && e.area === "onboarding")
              ?.action || "No observed step"}
          </button>
        ))}
        {report.cases
          .filter((c) => matches(c.member))
          .map(({ member: m, e, state }) => (
            <div
              key={e.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 py-3"
            >
              <button className="text-left" onClick={() => select(m.uid)}>
                <strong className="text-sky-300">{m.name}</strong> · {e.area}{" "}
                {e.action} · {e.outcome}
                <br />
                <small>
                  {time(e.at)} · {e.platform}
                </small>
              </button>
              <span
                className={
                  state === "open" ? "text-amber-300" : "text-emerald-300"
                }
              >
                {state}
              </span>
              {state === "open" && (
                <button
                  className={button}
                  onClick={() => review(e.id, "reviewed")}
                >
                  Reviewed
                </button>
              )}
              {["open", "reviewed"].includes(state) && (
                <button
                  className={button}
                  onClick={() => review(e.id, "resolved")}
                >
                  Resolve
                </button>
              )}
            </div>
          ))}
        {search && data.members.filter(matches).map((m) => (
            <button
              className={button}
              key={m.uid}
              onClick={() => select(m.uid)}
            >
              {m.name}
            </button>
          ))}
      </section>
      {member && (
        <div
          className="fixed inset-0 z-[500] flex justify-end bg-black/60"
          onClick={() => select("")}
        >
          <section
            role="dialog"
            aria-label="Activity timeline"
            className="h-full w-full max-w-lg overflow-auto bg-[#111827] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <button className={button} onClick={() => select("")}>
              Close
            </button>{" "}
            <button className={button} onClick={() => open(uid)}>
              Open member profile
            </button>
            <h2 className="my-4 text-xl font-bold">{member.name}</h2>Confirmed{" "}
            {time(member.at)} · {member.incomplete ? "Incomplete" : "Complete"}
            <p className="my-3">All activity in this period</p>
            {timeline.map((t, i) => (
              <div key={i} className="border-t border-white/10 py-2">
                <small className="text-slate-400">{time(t.at)}</small>
                <div>{t.label}</div>
              </div>
            ))}
          </section>
        </div>
      )}
    </div>
  )
}
