export function excluded(user: any) {
  const meta = user?.user_metadata
  return (
    !user ||
    meta?.analytics_opt_out === true ||
    ["admin", "superadmin"].includes(user.app_metadata?.role) ||
    [meta?.name, meta?.full_name, user.email].some(
      (value) => typeof value === "string" && /test/i.test(value),
    )
  )
}
const areas =
  "feed directory groups blog prayer testimonies events resources map orgs about privacy invite safety settings feedback saved posts conversations group-conversations notifications stories profile onboarding login signup forgot application me members invitations meeting-series push reports blocks ministry-role-requests verification-requests blog-posts".split(
    " ",
  )
const actions =
  "step1 step2 step3 step4 step5 finish skip upload save submit search screen tap runtime navigation read create update delete comment react join send rsvp open permission featureOpen featureAction".split(
    " ",
  )
const outcomes =
  "ok failed network denied invalid slow empty repeated entered backtrack".split(
    " ",
  )
export function validEvent(e: any) {
  return (
    e &&
    areas.includes(e.area) &&
    actions.includes(e.action) &&
    outcomes.includes(e.outcome) &&
    ["web", "ios"].includes(e.platform) &&
    Number.isInteger(e.ms) &&
    e.ms >= 0 &&
    e.ms <= 3600000 &&
    Object.keys(e).length === 5
  )
}
// Match /settings defaults. Never suppress a shared endpoint such as /posts.
const flags = ["photo_stories_enabled", "group_messages_enabled", "saved_posts_enabled"]
const gatedAreas = ["stories", "group-conversations", "saved"]
export function disabledAreas(settings: { key: string; value: unknown }[]) {
  const values = new Map(settings.map(({ key, value }) => [key, value]))
  return gatedAreas.filter((_, i) =>
    i === 0 ? values.get(flags[i]) === false : values.get(flags[i]) !== 1,
  )
}

export function registerFriction(
  app: any,
  base: string,
  db: any,
  caller: any,
  listUsers: any,
) {
  const read = async (q: any) => {
    const { data, error } = await q
    if (error) throw error
    return data
  }
  const disabled = async (client: any) => disabledAreas(await read(
    client.from("kv_store_5bb4c08d").select("key,value").in("key", flags),
  ))
  app.post(base + "/friction/events", async (c: any) => {
    const user = await caller(c.req.header("Authorization"))
    const batch = await c.req.json().catch(() => null)
    if (
      !Array.isArray(batch) ||
      !batch.length ||
      batch.length > 20 ||
      !batch.every(validEvent)
    )
      return c.json({}, 400)
    if (excluded(user)) return c.json({})
    if (
      user.user_metadata?.onboarding_complete === false &&
      batch.some((e) => e.area !== "onboarding")
    )
      return c.json({}, 403)
    const client = db()
    // Older clients may still poll a disabled feature. Keep unrelated events.
    const off = batch.some(e => gatedAreas.includes(e.area)) ? await disabled(client) : []
    const visible = batch.filter(e => !off.includes(e.area))
    if (visible.length) await read(client.rpc("record_friction", { member: user.id, batch: visible }))
    return c.json({})
  })
  app.use(base + "/admin/friction/*", async (c: any, next: any) => {
    const user = await caller(c.req.header("Authorization"))
    if (user?.app_metadata?.role !== "superadmin")
      return c.json({ error: "Forbidden" }, 403)
    c.set("reviewer", user.id)
    return next()
  })
  app.post(base + "/admin/friction/review", async (c: any) => {
    const { id, status } = await c.req.json()
    if (!Number.isSafeInteger(id) || !["reviewed", "resolved"].includes(status))
      return c.json({}, 400)
    await read(
      db()
        .from("friction_reviews")
        .insert({ event_id: id, status, reviewer: c.get("reviewer") }),
    )
    return c.json({ ok: true })
  })
  app.get(base + "/admin/friction/report", async (c: any) => {
    const client = db()
    const days = Number(c.req.query("days"))
    if (![1, 7, 30, 90].includes(days)) return c.json({}, 400)
    const since = new Date(
      Date.now() - Math.min(90, days * 2) * 86400000,
    ).toISOString()
    const users = (await listUsers()).filter(
      (u: any) =>
        u.confirmed_at &&
        !excluded(u) &&
        u.user_metadata?.status !== "suspended",
    )
    const members = users.map((u: any) => ({
      uid: u.id,
      name: u.user_metadata?.full_name || u.user_metadata?.name || "Member",
      at: u.confirmed_at,
      incomplete: u.user_metadata?.onboarding_complete === false,
    }))
    const ids = new Set(members.map((m: any) => m.uid))
    const off = await disabled(client)
    const events: any[] = []
    let cursor
    for (let i = 0; i < 20; i++) {
      let query = client
        .from("friction_events")
        .select("*,friction_reviews(status,id)")
        .gte("at", since)
        .order("id", { ascending: false })
        .limit(1000)
      for (const area of off) query = query.neq("area", area)
      if (cursor) query = query.lt("id", cursor)
      const rows = await read(query)
      for (const { friction_reviews, ...row } of rows)
        if (!row.uid || ids.has(row.uid))
          events.push({
            ...row,
            status: friction_reviews.sort((a: any, b: any) => b.id - a.id)[0]
              ?.status,
          })
      if (rows.length < 1000) {
        cursor = null
        break
      }
      cursor = rows[rows.length - 1].id
    }
    const mail = await read(
      client
        .from("network_email_jobs")
        .select("recipient_id,source_key,due_at,delivery_state")
        .eq("kind", "onboarding")
        .eq("state", "sent")
        .gte("due_at", since),
    )
    return c.json({
      members,
      events,
      limited: !!cursor,
      mail: mail.filter((m: any) => ids.has(m.recipient_id)),
    })
  })
}
