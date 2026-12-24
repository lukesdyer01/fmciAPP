import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import ts from "typescript"
async function load(path) {
  const js = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText
  return import(
    "data:text/javascript;base64," + Buffer.from(js).toString("base64")
  )
}
const { cleanSample, registerPerformance, counters } = await load(
  "supabase/functions/dynamic-endpoint/performance.ts",
)
test("measurements strip identifiers and separate synthetic monitoring", () => {
  const good = { metric: "LCP", area: "site", value: 1750, platform: "desktop" }
  assert.deepEqual(
    cleanSample({ ...good, uid: "somebody", url: "private" }),
    good,
  )
  for (const bad of [
    { value: -2 },
    { value: Infinity },
    { metric: "website" },
    { area: "private" },
    { platform: "probe" },
  ])
    assert.equal(cleanSample({ ...good, ...bad }), null)
  assert.equal(cleanSample(good, true), null)
  assert.equal(
    cleanSample({ metric: "website", value: 1, release: "aabbccd" }, true)
      .platform,
    "probe",
  )
})
test("CPU counter parsing discards unrelated metrics", () => {
  assert.equal(counters("help"), null)
  assert.deepEqual(
    counters(
      'node_cpu_seconds_total{cpu="0",mode="idle"} 40\nnode_cpu_seconds_total{cpu="0",mode="user"} 10',
    ),
    { idle: 40, total: 50 },
  )
})
test("performance reports and threshold edits require superadmin", async () => {
  let guard
  for (const role of ["member", "admin", "superadmin"]) {
    registerPerformance(
      { use: (path, fn) => (guard = fn), post() {}, put() {}, get() {} },
      "",
      null,
      async () => ({ app_metadata: { role } }),
      null,
    )
    assert.equal(
      await guard({ req: { header() {} }, json: (_, code) => code }, () => 200),
      role === "superadmin" ? 200 : 403,
    )
  }
})
test("operational emails require current superadmin and use the dashboard link", async () => {
  const { eligibleForEmail, emailDestination } = await load(
    "supabase/functions/email-notifications/eligibility.ts",
  )
  const { notificationEmail, preferenceFor } = await load(
    "supabase/functions/email-notifications/email.ts",
  )
  const user = {
    email: "admin@example.org",
    email_confirmed_at: "2026-11-01",
    user_metadata: { age13_confirmed: true },
  }
  for (const role of ["member", "admin", "superadmin"])
    assert.equal(
      eligibleForEmail({ ...user, app_metadata: { role } }, "performance"),
      role === "superadmin",
    )
  const link = await emailDestination(null, { kind: "performance" })
  assert.ok(link.endsWith("?admin=performance"))
  assert.equal(preferenceFor("performance"), "enabled")
  const mail = notificationEmail(
    "performance",
    link,
    "https://example.org",
    "Alert — API <test>",
  )
  assert.ok(mail.text.includes(link) && !mail.html.includes("<test>"))
})

test("welcome engagement records successful feature actions without user content", () => {
  const source=readFileSync('src/lib/friction.ts','utf8')
  assert.match(source,/featureAction/)
  assert.match(source,/outcome==='ok'/)
  assert.doesNotMatch(source,/searchTerm|messageBody|formValue/)
})

test("admin dashboard metrics count this UTC week, prayers and open reports while excluding TEST accounts", async () => {
  const { calculateDashboardMetrics } = await load(
    "supabase/functions/dynamic-endpoint/dashboardMetrics.ts",
  )
  const now = Date.parse("2026-12-24T19:00:00Z")
  const result = calculateDashboardMetrics(
    [
      { id: "old", authorId: "member", type: "post", createdAt: "2026-12-20T23:59:59Z" },
      { id: "this-week", authorId: "member", type: "post", createdAt: "2026-12-21T00:00:00Z" },
      { id: "test-post", authorId: "test-user", type: "post", createdAt: "2026-12-24T10:00:00Z" },
      { id: "prayer-open", authorId: "member", type: "prayer" },
      { id: "prayer-answered", authorId: "member", type: "prayer", prayerStatus: "answered" },
      { id: "prayer-test", authorId: "test-user", type: "prayer" },
    ],
    [{ status: "open" }, { status: "actioned" }, { status: "dismissed" }],
    [{ id: "test-user", email: "qa-test@example.org", user_metadata: { full_name: "QA Test" } }],
    now,
  )
  assert.deepEqual(result, {
    postsThisWeek: 1,
    prayerRequests: 2,
    unansweredPrayerRequests: 1,
    openReports: 1,
  })
})

test("performance test-alert handler queues only to the verified superadmin", async()=>{
 let handler,inserted
 const app={use(){},get(){},post:(path,fn)=>{if(path.endsWith('test-alert'))handler=fn},put(){}}
 const db=()=>({from:()=>({insert:async row=>{inserted=row;return {error:null}}})})
 const caller=async()=>({id:'sa',app_metadata:{role:'superadmin'}})
 const {registerPerformance}=await load('supabase/functions/dynamic-endpoint/performance.ts')
 registerPerformance(app,'/x',db,caller,()=>false)
 const result=await handler({req:{header:()=>''},json:async()=>({}),json:(body)=>body})
 assert.equal(result.ok,true)
 assert.equal(inserted.recipient_id,'sa')
 assert.equal(inserted.kind,'performance')
 assert.match(inserted.source_key,/^performance:test:/)
})

test("performance report keeps latest samples and email jobs in their correct response fields", async () => {
  let handler
  const samples = [{ metric: "api", value: 320, at: "2026-12-24T19:00:00Z", release: "" }]
  const mail = [{ source_key: "performance:test:abc", state: "sent", delivery_state: "delivered", created_at: "2026-12-24T19:00:00Z" }]
  const builder = (data) => {
    const q = {
      select() { return q }, eq() { return q }, order() { return q }, limit() { return q },
      gte() { return q }, not() { return q }, in() { return q }, or() { return q },
      then(resolve, reject) { return Promise.resolve({ data, error: null }).then(resolve, reject) },
    }
    return q
  }
  const db = () => ({
    rpc: async () => ({ data: [], error: null }),
    from: (table) => builder(table === "network_email_jobs" ? mail : samples),
  })
  const app = { use() {}, post() {}, put() {}, get: (path, fn) => { if (path.endsWith("/admin/performance/report")) handler = fn } }
  const caller = async () => ({ id: "sa", app_metadata: { role: "superadmin" } })
  const { registerPerformance } = await load("supabase/functions/dynamic-endpoint/performance.ts")
  registerPerformance(app, "/x", db, caller, () => false)
  const result = await handler({ req: { header: () => "", query: (key) => key === "days" ? "7" : "" }, json: (body) => body })
  assert.deepEqual(result.latest, samples)
  assert.deepEqual(result.mail, mail)
})
