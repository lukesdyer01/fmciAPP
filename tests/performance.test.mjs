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
