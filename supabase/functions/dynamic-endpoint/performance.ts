const areas =
  "site feed groups events resources orgs settings posts conversations group-conversations notifications stories profile me members invitations meeting-series push reports blocks ministry-role-requests verification-requests blog-posts directory prayer testimonies".split(
    " ",
  )
const probeMetrics = [
  "website",
  "backend",
  "siteTime",
  "backendTime",
  "bundleKB",
  "deployment",
  "lighthouse",
  "labLCP",
  "deploySeconds",
]
export function cleanSample(row: any, probe = false) {
  if (
    !row ||
    !Number.isFinite(row.value) ||
    row.value < 0 ||
    row.value > 3600000
  )
    return null
  const { metric, value, platform, area } = row
  if (probe) {
    if (
      !probeMetrics.includes(metric) ||
      typeof row.release !== "string" ||
      !/^([0-9a-f]{7,40})$/.test(String(row.release))
    )
      return null
    return {
      metric,
      value,
      area: "external",
      platform: "probe",
      release: row.release,
    }
  }
  if (
    !["mobile", "desktop", "ios"].includes(platform) ||
    !areas.includes(area) ||
    !["LCP", "CLS", "INP", "TTFB", "ready", "server", "api", "errors"].includes(
      metric,
    )
  )
    return null
  if (metric === "errors" && ![0, 100].includes(value)) return null
  return { metric, value, platform, area }
}
export function registerPerformance(
  app: any,
  base: string,
  db: any,
  caller: any,
  excluded: any,
) {
  const read = async (q: any) => {
    const { data, error } = await q
    if (error) throw error
    return data
  }
  app.post(base + "/performance", async (c: any) => {
    const user = await caller(c.req.header("Authorization"))
    if (excluded(user)) return c.json({})
    const items = await c.req.json().catch(() => null)
    if (!Array.isArray(items) || items.length > 40) return c.json({}, 400)
    const batch = items.map((r: any) => cleanSample(r))
    if (batch.some((r: any) => !r)) return c.json({}, 400)
    await read(db().rpc("perf_ingest", { member: user.id, batch }))
    return c.json({})
  })
  app.use(base + "/admin/performance/*", async (c: any, next: any) => {
    const user = await caller(c.req.header("Authorization"))
    if (user?.app_metadata?.role !== "superadmin")
      return c.json({ error: "Forbidden" }, 403)
    return next()
  })
  app.post(base + "/admin/performance/test-alert", async (c: any) => {
    const user = await caller(c.req.header("Authorization"))
    if (user?.app_metadata?.role !== "superadmin") return c.json({ error: "Forbidden" }, 403)
    const id = crypto.randomUUID()
    const { error } = await db().from("network_email_jobs").insert({
      recipient_id: user.id, actor_id: user.id, kind: "performance",
      source_key: "performance:test:" + id, due_at: new Date().toISOString(),
      performance_message: "Test alert — FMCI System Performance email delivery is working.",
    })
    if (error) return c.json({ error: "Could not queue test alert" }, 503)
    return c.json({ ok: true, id })
  })
  app.put(base + "/admin/performance/limits", async (c: any) => {
    const { metric, warning, critical } = await c.req.json()
    if (
      !Number.isFinite(warning) ||
      !Number.isFinite(critical) ||
      warning <= 0 ||
      critical <= warning ||
      critical > 3600000
    )
      return c.json({ error: "Invalid limits" }, 400)
    await read(
      db()
        .from("perf_limits")
        .update({ warning, critical })
        .eq("metric", metric)
        .select()
        .single(),
    )
    return c.json({ ok: true })
  })
  app.get(base + "/admin/performance/report", async (c: any) => {
    const client = db(),
      days = Number(c.req.query("days")),
      device = c.req.query("device") || ""
    if (
      ![1, 7, 30, 90].includes(days) ||
      !["", "ios", "mobile", "desktop"].includes(device)
    )
      return c.json({}, 400)
    const now = Date.now(),
      iso = (n: number) => new Date(n).toISOString()
    const start =
      days === 1
        ? Date.parse(iso(now).slice(0, 10) + "T00:00:00Z")
        : now - days * 86400000
    const stats = (lo: number, hi: number) =>
      read(client.rpc("perf_report", { lo: iso(lo), hi: iso(hi), device }))
    const user = await caller(c.req.header("Authorization"))
    const [current, previous, history, limits, incidents, deploys, latest, mail] =
      await Promise.all([
        stats(start, now),
        stats(start - (now - start), start),
        read(
          client.rpc("perf_trend", {
            lo: iso(start),
            device,
            unit: days === 1 ? "hour" : "day",
          }),
        ),
        read(client.from("perf_limits").select("*").order("metric")),
        read(
          client
            .from("perf_incidents")
            .select("*")
            .or("closed.is.null,opened.gte." + iso(start))
            .order("opened", { ascending: false })
            .limit(100),
        ),
        read(
          client
            .from("perf_samples")
            .select("at,metric,value,release")
            .eq("platform", "probe")
            .not("release", "is", null)
            .in("metric", [
              "deployment",
              "bundleKB",
              "lighthouse",
              "labLCP",
              "deploySeconds",
            ])
            .gte("at", iso(start))
            .order("at", { ascending: false })
            .limit(100),
        ),
        read(client.from("network_email_jobs")
          .select("created_at,state,delivery_state,source_key,performance_message")
          .eq("recipient_id",user.id).eq("kind","performance")
          .order("created_at",{ascending:false}).limit(20)),
        read(
          client
            .from("perf_samples")
            .select("metric,value,at")
            .in("metric", [
              "cpu",
              "dbMB",
              "storageMB",
              "connections",
              "website",
              "backend",
              "siteTime",
              "backendTime",
            ])
            .order("at", { ascending: false })
            .limit(300),
        ),
      ])
    return c.json({
      current,
      previous,
      history,
      limits,
      incidents,
      deploys,
      latest,
      mail,
      approximate: days >= 30,
    })
  })
}

// Keep only CPU counters. Never store the raw Prometheus response.
export function counters(text: string) {
  let idle = 0,
    total = 0
  for (const line of text.split("\n")) {
    const match = line.match(
      /^node_cpu_seconds_total\{([^}]+)\}\s+([\d.eE+-]+)/,
    )
    if (!match || /mode="guest(_nice)?"/.test(match[1])) continue
    total += Number(match[2])
    if (match[1].includes('mode="idle"')) idle += Number(match[2])
  }
  return idle > 0 && Number.isFinite(total) ? { idle, total } : null
}
export async function collectCPU(client: any, url: string, key: string) {
  const response = await fetch(url + "/customer/v1/privileged/metrics", {
    redirect: "error",
    signal: AbortSignal.timeout(4500),
    headers: { Authorization: "Basic " + btoa("service_role:" + key) },
  })
  if (!response.ok) return
  const values = counters(await response.text())
  if (!values) return
  const { data } = await client
    .from("perf_samples")
    .select("metric,value,at")
    .in("metric", ["idleSeconds", "cpuSeconds"])
    .order("at", { ascending: false })
    .limit(2)
  const rows = [
    { metric: "idleSeconds", value: values.idle },
    { metric: "cpuSeconds", value: values.total },
  ]
  const idle = data?.find((r: any) => r.metric === "idleSeconds"),
    total = data?.find((r: any) => r.metric === "cpuSeconds")
  if (
    idle &&
    total &&
    idle.at === total.at &&
    values.total > total.value &&
    values.idle >= idle.value &&
    Date.now() - Date.parse(idle.at) > 60000
  ) {
    const usage =
      100 * (1 - (values.idle - idle.value) / (values.total - total.value))
    if (usage >= 0 && usage <= 100) rows.push({ metric: "cpu", value: usage })
  }
  await client
    .from("perf_samples")
    .insert(
      rows.map((row) => ({ ...row, platform: "probe", area: "database" })),
    )
}
