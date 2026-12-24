import test from "node:test"
import assert from "node:assert/strict"
import ts from "typescript"
import { readFileSync } from "node:fs"
const load = (path) =>
  import(
    "data:text/javascript;base64," +
      Buffer.from(
        ts.transpileModule(readFileSync(path, "utf8"), {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
          },
        }).outputText,
      ).toString("base64")
  )
const { summarize } = await load("src/lib/frictionReport.ts")
const { excluded, registerFriction, validEvent } = await load(
  "supabase/functions/dynamic-endpoint/friction.ts",
)
const event = {
  area: "profile",
  action: "save",
  outcome: "failed",
  ms: 300,
  platform: "ios",
}
test("exclude test accounts, admin activity, opt outs and arbitrary data", () => {
  for (const user of [
    { email: "dev+TEST@example.org" },
    { user_metadata: { full_name: "Test Member" } },
    { user_metadata: { analytics_opt_out: true } },
    { app_metadata: { role: "superadmin" } },
  ])
    assert.ok(excluded(user))
  assert.ok(!excluded({ email: "member@example.org" }))
  assert.ok(validEvent(event))
  for (const extra of [
    { uid: "other" },
    { area: "some private text" },
    { ms: -1 },
    { email: "private" },
  ])
    assert.ok(!validEvent({ ...event, ...extra }))
})
test("only superadmins may access reports and review writes", async () => {
  let gate
  const app = { use: (path, fn) => (gate = fn), get() {}, post() {} }
  for (const role of ["member", "admin", "superadmin"]) {
    registerFriction(
      app,
      "",
      null,
      async () => ({ app_metadata: { role } }),
      null,
    )
    assert.equal(
      await gate(
        { req: { header() {} }, json: (_, code) => code, set() {} },
        () => 200,
      ),
      role === "superadmin" ? 200 : 403,
    )
  }
})
test("three distinct failures alert, recovery requires same member and action", () => {
  const now = Date.now(),
    members = ["a", "b", "c"].map((uid) => ({
      uid,
      name: uid,
      at: new Date(now - 90000000).toISOString(),
      incomplete: true,
    }))
  const events = members.map(({ uid }, id) => ({
    ...event,
    uid,
    id,
    at: new Date(now - 9000).toISOString(),
  }))
  events.unshift({
    ...events[0],
    id: 5,
    outcome: "ok",
    at: new Date(now - 100).toISOString(),
  })
  const r = summarize({ members, events }, now - 86400000, now)
  assert.equal(r.metrics[5], "33%")
  assert.equal(r.cases.filter((c) => c.state === "recovered").length, 1)
  assert.equal(r.stuck.length, 3)
  assert.ok(r.alerts.some((a) => a.startsWith("Critical")))
  assert.equal(summarize({ members, events }, 0, now, "web").rows.length, 0)
})

test("disabled features are omitted without losing genuine failures in the same batch", async () => {
  const { disabledAreas } = await load("supabase/functions/dynamic-endpoint/friction.ts")
  const settings = [{key:"photo_stories_enabled", value:false}]
  assert.deepEqual(disabledAreas(settings), ["stories","group-conversations","saved"])
  assert.deepEqual(disabledAreas([{key:"group_messages_enabled",value:1},{key:"saved_posts_enabled",value:1}]), [])
  let ingest
  const app = {post(path, fn){ if(path==="/friction/events") ingest=fn }, use(){}, get(){}}
  const writes = []
  const db = () => ({
    from:()=>({select:()=>({in:()=>({data:settings})})}),
    rpc:(_, {batch})=>{writes.push(batch);return {}},
  })
  registerFriction(app,"",db,async()=>({id:"member"}),null)
  const send = batch=>ingest({req:{header(){},json:async()=>batch},json:(_,status=200)=>status})
  const stories={...event,area:"stories",action:"read"}
  assert.equal(await send([stories]),200)
  assert.equal(await send([stories,event]),200)
  settings[0].value=true
  assert.equal(await send([stories]),200)
  assert.deepEqual(writes,[[event],[stories]])
})
