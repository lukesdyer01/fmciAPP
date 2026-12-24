export type Entry = {
  id: number
  uid: string | null
  at: string
  area: string
  action: string
  outcome: string
  platform: string
  ms: number
  status?: string
}
export type Person = { uid: string; name: string; at: string; incomplete: boolean }
export type Report = {
  events: Entry[]
  members: Person[]
  limited: boolean
  mail: {
    recipient_id: string
    source_key: string
    due_at: string
    delivery_state: string
  }[]
}
export const failed = (e: Entry) =>
  ["failed", "network", "denied", "invalid"].includes(e.outcome)
const attempt = (e: Entry) =>
  failed(e) || e.outcome === "ok" || e.outcome === "empty"
const slow = (e: Entry) => e.action === "read" && e.ms > 3000
const distinct = (rows: Entry[]) =>
  new Set(rows.map((e) => e.uid).filter(Boolean)).size
export const rate = (a: number, b: number) =>
  b ? Math.round((a * 100) / b) + "%" : "—"
export function summarize(
  data: Report,
  from: number,
  to: number,
  platform = "",
  area = "",
) {
  const all = data.events.filter(
    (e) => Date.parse(e.at) < to && (!platform || e.platform === platform),
  )
  const rows = all.filter(
    (e) => Date.parse(e.at) >= from && (!area || e.area === area),
  )
  const errors = rows.filter(failed)
  const seen = new Set<string>(),
    recovered = new Set<number>()
  const issues = new Map<string, Entry>()
  const groups = new Map<string, Entry[]>()
  const hour = to - 3600000
  const alerts = new Set<string>()
  for (const e of rows) {
    const key = e.area + " · " + e.action
    const memberKey = key + e.uid
    const group = groups.get(key) ?? []
    groups.set(key, group)
    group.push(e)
    if (e.outcome === "ok") seen.add(memberKey)
    if (failed(e) && e.uid && seen.has(memberKey)) recovered.add(e.id)
    if (
      e.uid &&
      (failed(e) ||
        slow(e) ||
        ["repeated", "backtrack", "empty"].includes(e.outcome)) &&
      !issues.has(memberKey)
    )
      issues.set(memberKey, e)
  }
  const hotspots = Array.from(groups, ([key, g]) => {
    const failures = g.filter(failed),
      loads = g.filter(slow)
    const affected = g.filter(
      (e) =>
        failed(e) ||
        slow(e) ||
        ["repeated", "backtrack", "empty"].includes(e.outcome),
    )
    const recent = failures.filter((e) => Date.parse(e.at) >= hour)
    if (distinct(recent) >= 3)
      alerts.add(
        "Critical · " +
          key +
          " failed for " +
          distinct(recent) +
          " members in an hour",
      )
    if (loads.filter((e) => Date.parse(e.at) >= hour).length >= 5)
      alerts.add("Slow · " + key + " exceeded 3 seconds at least five times")
    const members = new Map<string, number>()
    for (const e of recent)
      if (e.uid && Date.parse(e.at) >= to - 600000)
        members.set(e.uid, (members.get(e.uid) ?? 0) + 1)
    for (const [uid, n] of members)
      if (n >= 3)
        alerts.add(
          "High · " +
            (data.members.find((m) => m.uid === uid)?.name || "Member") +
            " · " +
            key +
            " failed " +
            n +
            " times in ten minutes",
        )
    if (g.some((e) => e.outcome === "repeated" && Date.parse(e.at) >= hour))
      alerts.add("Check repeated taps · " + key)
    return {
      key,
      count: distinct(affected),
      failures: failures.length,
      attempts: g.filter(attempt).length,
      slow: loads.length,
      signals: affected.length,
    }
  })
    .filter((g) => g.signals)
    .sort(
      (a, b) =>
        b.count - a.count || b.failures / b.attempts - a.failures / a.attempts,
    )
  const onboarding = all.filter((e) => e.area === "onboarding")
  const cohort = data.members.filter(
    (m) =>
      Date.parse(m.at) >= from &&
      Date.parse(m.at) < to &&
      (!platform || onboarding.some((e) => e.uid === m.uid)),
  )
  const funnel = Array.from(
    { length: 5 },
    (_, i) =>
      cohort.filter((m) =>
        onboarding.some(
          (e) => e.uid === m.uid && e.action === "step" + (i + 1),
        ),
      ).length,
  )
  const stepSeconds = funnel.map((_,i)=>{
    const samples = onboarding.filter(e=>e.action==='step'+(i+1)&&e.outcome==='ok'&&cohort.some(m=>m.uid===e.uid))
    return samples.length ? Math.round(samples.reduce((total,e)=>total+e.ms,0)/samples.length/1000)+'s avg' : '—'
  })
  const complete = cohort.filter((m) => !m.incomplete)
  const saves = onboarding.filter(
    (e) =>
      ["finish", "skip"].includes(e.action) &&
      e.outcome === "ok" &&
      cohort.some((m) => m.uid === e.uid),
  )
  const stuck = data.members.filter(
    (m) =>
      m.incomplete &&
      Date.parse(m.at) <= to - 86400000 &&
      (!area || area === "onboarding") &&
      (!platform || onboarding.some((e) => e.uid === m.uid)),
  )
  for (const m of stuck)
    alerts.add("High · " + m.name + " · onboarding incomplete for 24+ hours")
  const cases = Array.from(issues.values())
    .map((e) => ({
      e,
      member: data.members.find((m) => m.uid === e.uid)!,
      state: recovered.has(e.id) ? "recovered" : e.status || "open",
    }))
    .filter((c) => c.member)
  const affected = distinct(Array.from(issues.values()))
  return {
    rows,
    cases,
    stuck,
    alerts: [...alerts],
    hotspots,
    cohort,
    funnel, stepSeconds,
    complete,
    saves,
    metrics: [
      affected,
      errors.length,
      rate(complete.length, cohort.length),
      stuck.length,
      saves.length
        ? Math.round(
            saves.reduce((a, e) => a + e.ms, 0) / saves.length / 1000,
          ) + "s"
        : "—",
      rate(recovered.size, errors.filter((e) => e.uid).length),
      rows.filter(slow).length,
    ],
  }
}
