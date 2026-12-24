import { test } from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import ts from "typescript"
async function load(path) {
  const source = await readFile(new URL(path, import.meta.url), "utf8")
  return import(
    `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString("base64")}`
  )
}
const { notificationEmail, preferenceFor, retryState } = await load(
  "../supabase/functions/email-notifications/email.ts",
)
const { emailDestination } = await load(
  "../supabase/functions/email-notifications/eligibility.ts",
)
function database(values = {}, rows = {}) {
  return {
    from(table) {
      const filters = {}
      const q = new Proxy({}, {
        get(_, method) {
          if (method === "then")
            return (resolve) =>
              resolve({
                data:
                  table === "kv_store_5bb4c08d"
                    ? { value: values[filters.key] }
                    : (rows[table] ?? null),
                error: null,
              })
          return (...args) => {
            if (method === "eq") filters[args[0]] = args[1]
            return q
          }
        },
      })
      return q
    },
  }
}
test("notification email includes destinations and unsubscribe without private message content", () => {
  const email = notificationEmail(
    "direct",
    "https://fmci.network/?messageFrom=sender",
    "https://example.com/unsubscribe",
  )
  assert.match(email.subject, /unread direct message/)
  assert.match(email.html, /View notification/)
  assert.match(email.text, /unsubscribe/)
  assert.equal(preferenceFor("group"), "messages")
  assert.equal(preferenceFor("mention"), "mentions")
  assert.equal(preferenceFor("reply"), "replies")
  assert.equal(retryState(8, 0), "failed")
  assert.equal(retryState(1, 24 * 3600000), "failed")
  assert.equal(retryState(2, 100), "pending")
})
const direct = {
  kind: "direct",
  recipient_id: "member",
  actor_id: "actor",
  conversation_id: "conversation",
  message_id: "message",
}
const conv = {
  id: "conversation",
  participantIds: ["member", "actor"],
  messages: [{ id: "message", createdAt: "2026-11-01T01:00:00Z" }],
}
test("message reminders require unread, visible conversations and respect blocking both ways", async () => {
  assert.match(
    await emailDestination(database({ conversations: [conv] }), direct),
    /messageFrom=actor/,
  )
  for (const c of [
    { ...conv, lastReadAt: { member: "2026-11-01T02:00:00Z" } },
    { ...conv, deletedBy: { member: true } },
    { ...conv, messages: [] },
  ])
    assert.equal(
      await emailDestination(database({ conversations: [c] }), direct),
      null,
    )
  assert.equal(
    await emailDestination(
      database({ conversations: [conv], user_blocks: { actor: ["member"] } }),
      direct,
    ),
    null,
  )
})
test("activity reminders suppress read, deleted, reported and private inaccessible targets", async () => {
  const job = {
    kind: "mention",
    recipient_id: "member",
    actor_id: "actor",
    notification_id: "notice",
  }
  const notice = { id: "notice", post_id: "post", read_at: null }
  const post = { id: "post", authorId: "actor" }
  const db = (p = post, n = notice, extra = {}) =>
    database({ posts: p ? [p] : [], ...extra }, {
      network_reaction_notifications: n,
    })
  assert.match(await emailDestination(db(), job), /notification=notice/)
  assert.equal(await emailDestination(db(null), job), null)
  assert.equal(
    await emailDestination(db(post, { ...notice, read_at: "now" }), job),
    null,
  )
  assert.equal(
    await emailDestination(
      db({ ...post, visibility: "private", orgId: "org" }),
      job,
    ),
    null,
  )
  assert.equal(
    await emailDestination(
      db(post, notice, {
        content_reports: [
          { reporterId: "member", targetType: "post", targetId: "post" },
        ],
      }),
      job,
    ),
    null,
  )
})
test("GitHub stale-check alerts and recovery emails are suppressed while other performance emails remain available", async () => {
  assert.equal(
    await emailDestination(null, {
      kind: "performance",
      performance_message: "Alert — No external checks received for one hour",
    }),
    null,
  )
  assert.equal(
    await emailDestination(null, {
      kind: "performance",
      performance_message: "Recovered — GitHub monitoring after 62 minutes",
    }),
    null,
  )
  assert.equal(
    await emailDestination(null, {
      kind: "performance",
      performance_message: "Alert — API p95 exceeded its threshold",
    }),
    "https://fmci.network/?admin=performance",
  )
})
test("worker rejects unauthenticated calls and unsubscribe GET never changes preferences", async () => {
  let handler,
    writes = 0
  const source = await readFile(
    new URL(
      "../supabase/functions/email-notifications/index.ts",
      import.meta.url,
    ),
    "utf8",
  )
  const js = ts.transpileModule(source.replace(/^import .*\n/gm, ""), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.None,
    },
  }).outputText
  new Function(
    "createClient",
    "Webhook",
    "notificationEmail",
    "preferenceFor",
    "retryState",
    "emailDestination",
    "Deno",
    js,
  )(
    () => ({
      from() {
        writes++
        throw Error("unexpected write")
      },
    }),
    class {},
    notificationEmail,
    preferenceFor,
    retryState,
    emailDestination,
    {
      env: {
        get: (k) => (k === "EMAIL_WORKER_SECRET" ? "private" : undefined),
      },
      serve: (fn) => (handler = fn),
    },
  )
  assert.equal(
    (await handler(new Request("https://example.com", { method: "POST" })))
      .status,
    401,
  )
  const page = await handler(
    new Request(
      "https://example.com?unsubscribe=00000000-0000-0000-0000-000000000001",
    ),
  )
  assert.equal(page.status, 303)
  assert.match(page.headers.get("location"), /email-unsubscribe.html#token=/)
  assert.equal(writes, 0)
  assert.equal(
    (
      await handler(
        new Request("https://example.com?webhook=1", { method: "POST" }),
      )
    ).status,
    503,
  )
})
test("group email eligibility honors feature flag, membership, mute and read boundary", async () => {
  const job = {
    kind: "group",
    recipient_id: "member",
    actor_id: "actor",
    conversation_id: "group",
    message_id: "12",
  }
  const member = { last_read_id: 10, history_after: 0, muted: false }
  const db = (me = member, flag = 1) =>
    database({ group_messages_enabled: flag }, {
      network_group_members: me,
      network_group_messages: { id: 12 },
    })
  assert.match(await emailDestination(db(), job), /groupConversation=group/)
  assert.equal(await emailDestination(db(null), job), null)
  assert.equal(
    await emailDestination(db({ ...member, muted: true }), job),
    null,
  )
  assert.equal(
    await emailDestination(db({ ...member, last_read_id: 12 }), job),
    null,
  )
  assert.equal(
    await emailDestination(db({ ...member, history_after: 12 }), job),
    null,
  )
  assert.equal(await emailDestination(db(member, 0), job), null)
})
const { registerEmailPreferences } = await load(
  "../supabase/functions/dynamic-endpoint/emailPreferences.ts",
)
test("email preferences remain caller scoped and never accept unsubscribe tokens from clients", async () => {
  const routes = {},
    calls = []
  const chain = new Proxy({}, {
    get(_, method) {
      if (method === "then")
        return (resolve) => resolve({ data: { enabled: false }, error: null })
      return (...args) => {
        calls.push([method, ...args])
        return chain
      }
    },
  })
  registerEmailPreferences(
    {
      get: (p, h) => (routes["get" + p] = h),
      put: (p, h) => (routes["put" + p] = h),
    },
    "/api",
    () => ({ from: () => chain }),
    async () => ({ id: "member" }),
  )
  const ctx = (body) => ({
    req: { header: () => "", json: async () => body },
    json: (body, status = 200) => ({ body, status }),
  })
  assert.equal(
    (await routes["put/api/me/email-preferences"](ctx({ enabled: true })))
      .status,
    400,
  )
  const result = await routes["put/api/me/email-preferences"](
    ctx({
      enabled: false,
      messages: true,
      mentions: true,
      wall: true,
      replies: true,
      user_id: "other",
      unsubscribe_token: "spoof",
    }),
  )
  assert.equal(result.status, 200)
  assert.deepEqual(calls.find((c) => c[0] === "upsert")[1], {
    user_id: "member",
    enabled: false,
    messages: true,
    mentions: true,
    wall: true,
    replies: true,
  })
})

test("onboarding email links to sign-in and explains all five steps", async () => {
  const link = await emailDestination(null, { kind: "onboarding" })
  assert.equal(link, "https://fmci.network/")
  const mail = notificationEmail("onboarding", link, "https://example.org/unsub")
  for (const body of [mail.html, mail.text]) {
    for (const phrase of [link, "Forgot password?", "photo is optional", "Add your church or organization, location and the year you joined FMCI.", "contacted", "five-fold", "Finish", "https://example.org/unsub"])
      assert.ok(body.includes(phrase))
  }
  assert.equal(preferenceFor("onboarding"), "enabled")
})

test("only incomplete eligible accounts receive reminders after five minutes", async () => {
  const { eligibleForEmail } = await load("../supabase/functions/email-notifications/eligibility.ts")
  const now = Date.parse("2026-12-24T12:00:00Z")
  const meta = { age13_confirmed: true, onboarding_complete: false }
  const user = { email: "test@example.org", email_confirmed_at: new Date(now - 300000).toISOString(), user_metadata: meta }
  const eligible = (changes = {}) => eligibleForEmail({ ...user, ...changes }, "onboarding", now)
  assert.ok(eligible())
  assert.equal(eligibleForEmail(user, "direct", now), false)
  assert.equal(eligibleForEmail(user, "onboarding", now - 1), false)
  assert.equal(eligible({ email_confirmed_at: null }), false)
  assert.equal(eligible({ banned_until: new Date(now + 1000).toISOString() }), false)
  for (const change of [{ onboarding_complete: true }, { onboarding_complete: undefined }, { status: "suspended" }, { age13_confirmed: false }])
    assert.equal(eligible({ user_metadata: { ...meta, ...change } }), false)
})

test("the follow-up is a distinct reminder with the same completion steps", () => {
  const mail = notificationEmail("onboarding_followup", "https://fmci.network/", "https://example.org/unsub")
  assert.match(mail.subject, /reminder/)
  assert.match(mail.text, /still unfinished/)
  assert.match(mail.html, /select Finish/)
})

test("signup mail requires a current superadmin and matching signup notice", async () => {
 const { eligibleForEmail } = await load("../supabase/functions/email-notifications/eligibility.ts")
 const user={email:"operator@example.org",email_confirmed_at:"2026-11-01",user_metadata:{age13_confirmed:true}}
 for(const role of ["member","admin","superadmin"])assert.equal(eligibleForEmail({...user,app_metadata:{role}},"signup"),role==="superadmin")
 const job={recipient_id:"s",actor_id:"a",kind:"signup",source_key:"signup:abc"}
 assert.equal(await emailDestination(database(),job),null)
 assert.equal(await emailDestination(database({}, {network_signup_notifications:{id:"abc"}}),job),"https://fmci.network/?notification=abc")
 assert.equal(preferenceFor("signup"),"enabled")
})

test("completed onboarding welcome has accessible branded feature links and text", async () => {
  const mail = notificationEmail("welcome", "https://fmci.network/", "https://fmci.network/settings")
  for (const title of ["Ministry pages", "Events", "Groups", "Prayer requests"])
    assert.ok(mail.text.includes(title) && mail.html.includes(title))
  assert.match(mail.html, /alt="Four illustrations/)
  assert.match(mail.html, /welcome-features\.png/)
  assert.match(mail.html, /Explore FMCI Network/)
  assert.match(mail.text, /Your participation helps/)
})

test("welcome is an enabled notification for completed profiles", async () => {
  const { eligibleForEmail, emailDestination } = await load("../supabase/functions/email-notifications/eligibility.ts")
  const user={email:"member@example.org",email_confirmed_at:"2026-11-01",user_metadata:{age13_confirmed:true,onboarding_complete:true}}
  assert.equal(eligibleForEmail(user,"welcome"),true)
  assert.equal(eligibleForEmail({...user,user_metadata:{...user.user_metadata,onboarding_complete:false}},"welcome"),false)
  assert.equal(await emailDestination(null,{kind:"welcome"}),"https://fmci.network/")
  assert.equal(preferenceFor("welcome"),"enabled")
})
