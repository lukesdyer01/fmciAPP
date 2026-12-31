import {cleanSample, registerPerformance, collectCPU} from "./performance.ts";
import { registerFriction, excluded } from "./friction.ts";
import { visibleActiveMembers } from "./activeMembers.ts";
import { registerEmailPreferences } from "./emailPreferences.ts";
import { visibleReactionNotifications } from "./reactionNotifications.ts";
import { applyPostReactions } from "./postReactions.ts";
import { registerGroupChats } from "./groupChats.ts";
import { paginateFeed, type TimelineItem } from "./feedPage.ts";
import { registerMemberTools } from "./memberTools.ts";
import { geocodeQueries, geocodeOnCooldown } from "./mapLocations.ts";
import { registerStories } from "./stories.ts";
import { contentSafetyIssue } from "./contentSafety.ts";
import { calculateDashboardMetrics } from "./dashboardMetrics.ts";
import { analyticsWindowDays, buildMemberActivity, totalSessionMinutes } from "./analyticsMetrics.ts";
import { Hono, type Context } from "npm:hono@4.11.7";
import { cors } from "npm:hono@4.11.7/cors";
import { logger } from "npm:hono@4.11.7/logger";
import { createClient } from "npm:@supabase/supabase-js@2.49.8";
import webpush from "npm:web-push@3.6.7";

const kvClient = () => createClient(
  Deno.env.get("SUPABASE_URL"),
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
);

const kv = {
  set: async (key: string, value: any): Promise<void> => {
    const { error } = await kvClient().from("kv_store_5bb4c08d").upsert({ key, value });
    if (error) throw new Error(error.message);
  },
  get: async (key: string): Promise<any> => {
    const { data, error } = await kvClient().from("kv_store_5bb4c08d").select("value").eq("key", key).maybeSingle();
    if (error) throw new Error(error.message);
    return data?.value;
  },
};

const app = new Hono();
const BASE = "/dynamic-endpoint";

app.use("*", logger(console.log));
app.use("*", async (c, next) => {
  const start=performance.now();
  c.header('Cache-Control', 'private, no-store');
  await next();
  c.header('X-FMCI-Duration',String(Math.round(performance.now()-start)));
});
app.use("/*", cors({
  origin: "*",
  allowHeaders: ["Content-Type", "Authorization", "X-Story-Caption"],
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  exposeHeaders: ["Content-Length","X-FMCI-Duration"],
  maxAge: 600,
}));

app.post(`${BASE}/performance/probe`,async c=>{
 const secret=Deno.env.get("PERF_PROBE_SECRET")
 if(!secret||c.req.header("x-probe-key")!==secret)return c.json({},403)
 const body=await c.req.json()
 if(!Array.isArray(body)||!body.length||body.length>10)return c.json({},400)
 const samples=body.map(r=>cleanSample(r,true))
 if(samples.some(r=>!r))return c.json({},400)
 const {error}=await kvClient().from('perf_samples').insert(samples)
 if(!error&&samples.some(r=>r?.metric==='website'))await collectCPU(kvClient(),SUPABASE_URL(),SERVICE_KEY()).catch(()=>{})
 return c.json({},error?500:200)
})

// Anonymous auth failures have no member identifiers or submitted fields.
app.post(`${BASE}/friction/auth`, async c => {
  const action = (await c.req.json().catch(()=>null))?.action;
  if (!["login","signup","forgot"].includes(action)) return c.json({},400);
  const {error} = await kvClient().rpc("record_friction",{member:null,batch:[{area:action,action:"submit",outcome:"failed",platform:"unknown",ms:0}]});
  return c.json({},error?500:200);
});

// Private community data requires a real, eligible member. Public policy pages
// are static; only health and registration settings are public API endpoints.
app.use(`${BASE}/*`, async (c, next) => {
  if (c.req.method === "OPTIONS") return next();
  if (["GET", "HEAD"].includes(c.req.method) && [`${BASE}/health`, `${BASE}/settings`].includes(c.req.path)) return next();
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller || caller.is_anonymous) return c.json({ error: "Sign in to access FMCI Network" }, 401);
  const deletingSelf = c.req.method === "DELETE" && c.req.path === `${BASE}/me`;
  if (!deletingSelf) {
    if (caller.user_metadata?.status === "suspended" || (caller.banned_until && new Date(caller.banned_until).getTime() > Date.now())) return c.json({ error: "Account access is restricted. Contact luke@dyerplex.com." }, 403);
    if (caller.user_metadata?.age13_confirmed !== true && caller.user_metadata?.age18_confirmed !== true) return c.json({ error: "Confirm you are at least 13 before continuing" }, 403);
    if (caller.user_metadata?.onboarding_complete === false && !(c.req.method === "POST" && c.req.path === `${BASE}/friction/events`)) return c.json({ error: "Complete signup before continuing" }, 403);
  }
  // Applies to creation AND edits, including nested article blocks and comments.
  // Reports are excluded so members can quote abusive content to moderators.
  if (["POST", "PUT", "PATCH"].includes(c.req.method) && /^\/dynamic-endpoint\/(posts|events|resources|blog-posts|groups|orgs|conversations)(?:\/|$)/.test(c.req.path) && c.req.header("Content-Type")?.includes("application/json")) {
    let body;
    try { body = await c.req.json(); } catch { return c.json({ error: "Invalid request" }, 400); }
    if (contentSafetyIssue(body)) return c.json({ error: "This text may violate the community rules. Edit it before posting, or contact luke@dyerplex.com for review." }, 422);
  }
  if (c.req.path.startsWith(`${BASE}/group-conversations`) && (await kv.get('group_messages_enabled')) !== 1) return c.json({ error: 'Group messaging is currently disabled', code: 'GROUP_MESSAGING_DISABLED' }, 403);
  await next();
});

const SUPABASE_URL = () => Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY  = () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const IMPERSONATION_PREFIX = "fmci_act_as_";

async function getAuthUserById(userId: string) {
  const res = await fetch(`${SUPABASE_URL()}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${SERVICE_KEY()}`, apikey: SERVICE_KEY() },
  });
  if (!res.ok) return null;
  const body = await res.json();
  return body.user ?? body;
}

async function getImpersonatedUser(token: string) {
  const session = await kv.get(`admin_impersonation:${token}`);
  if (!session || session.revokedAt || Date.parse(session.expiresAt) <= Date.now()) return null;
  const [superAdmin, target, orgs] = await Promise.all([
    getAuthUserById(session.superAdminUserId),
    getAuthUserById(session.targetUserId),
    kv.get("orgs"),
  ]);
  if (!superAdmin || callerRole(superAdmin) !== "superadmin" || !target) return null;
  const org = (orgs ?? SEED_ORGS).find((item: any) => item.id === session.organizationId);
  const targetRole = org ? orgRole(org, target.id) : undefined;
  if (targetRole !== "admin" && targetRole !== "owner") return null;
  if (target.is_anonymous || !target.confirmed_at || target.user_metadata?.status === "suspended") return null;
  if (target.banned_until && Date.parse(target.banned_until) > Date.now()) return null;
  // The acting session is limited to the selected ministry role even if the
  // target also has platform-wide admin privileges.
  return { ...target, app_metadata: { ...(target.app_metadata ?? {}), role: "member" } };
}

async function getCallerUser(authHeader: string | undefined) {
  if (!authHeader) return null;
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (token.startsWith(IMPERSONATION_PREFIX)) return await getImpersonatedUser(token);
  const res = await fetch(`${SUPABASE_URL()}/auth/v1/user`, {
    headers: { Authorization: authHeader, apikey: SERVICE_KEY() },
  });
  if (!res.ok) return null;
  return await res.json();
}

registerPerformance(app,BASE,kvClient,getCallerUser,excluded);
registerFriction(app,BASE,kvClient,getCallerUser,listAuthUsers);
registerGroupChats(app, BASE, kvClient, getCallerUser, kv, sendPushToUser, membersBlocked);

registerMemberTools(app, BASE, kvClient, getCallerUser);
registerEmailPreferences(app, BASE, kvClient, getCallerUser);

registerStories(app, BASE, kvClient, getCallerUser, kv, callerRole);

function callerRole(user: any): string {
  return user?.app_metadata?.role ?? "member";
}

async function listAuthUsers() {
  const users: any[] = [];
  const perPage = 200;
  for (let page = 1; ; page++) {
    const res = await fetch(
      `${SUPABASE_URL()}/auth/v1/admin/users?page=${page}&per_page=${perPage}`,
      { headers: { Authorization: `Bearer ${SERVICE_KEY()}`, apikey: SERVICE_KEY() } },
    );
    if (!res.ok) throw new Error("Unable to load member records");
    const data = await res.json();
    const batch = Array.isArray(data) ? data : (data.users ?? []);
    users.push(...batch);
    if (batch.length < perPage) return users;
  }
}

async function setUserRole(userId: string, role: string) {
  return await fetch(`${SUPABASE_URL()}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${SERVICE_KEY()}`, apikey: SERVICE_KEY(), "Content-Type": "application/json" },
    body: JSON.stringify({ app_metadata: { role } }),
  });
}

async function updateUserMeta(userId: string, meta: Record<string, any>, trustedClaims?: Record<string, unknown>) {
  return await fetch(`${SUPABASE_URL()}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${SERVICE_KEY()}`, apikey: SERVICE_KEY(), "Content-Type": "application/json" },
    body: JSON.stringify({ user_metadata: meta, ...(trustedClaims ? { app_metadata: trustedClaims } : {}) }),
  });
}

// Web Push (iOS 16.4+/Android for a home-screen-installed PWA). Subscriptions
// are stored in the KV store, never in user_metadata — anything in
// user_metadata gets embedded in every JWT the user is issued (see
// EditProfileModal.tsx's comment on the avatar-base64 incident), and a
// subscription object is the same risk profile, just via a different field.
const VAPID_PUBLIC_KEY  = () => Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const VAPID_PRIVATE_KEY = () => Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const VAPID_SUBJECT     = () => Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@fmci.network";

async function getUserSubscriptions(userId: string): Promise<any[]> {
  const all = await kv.get("push_subscriptions") ?? {};
  return Array.isArray(all[userId]) ? all[userId] : [];
}

async function saveUserSubscriptions(userId: string, subs: any[]): Promise<void> {
  const all = await kv.get("push_subscriptions") ?? {};
  await kv.set("push_subscriptions", { ...all, [userId]: subs });
}

// Returns false only for a definitive 404/410 (subscription expired/revoked)
// so the caller can prune it — anything else (network blip, 5xx) throws and
// is treated as transient, keeping the subscription for the next attempt.
async function sendWebPush(subscription: any, payload: string): Promise<boolean> {
  webpush.setVapidDetails(VAPID_SUBJECT(), VAPID_PUBLIC_KEY(), VAPID_PRIVATE_KEY());
  try {
    await webpush.sendNotification(subscription, payload);
    return true;
  } catch (err: any) {
    if (err?.statusCode === 404 || err?.statusCode === 410) return false;
    throw err;
  }
}

// Native iOS push, sent straight to APNs over HTTP/2. An earlier revision
// proxied through Firebase Cloud Messaging on the assumption that Deno's fetch
// couldn't hold an HTTP/2 connection to Apple; it can — a direct request comes
// back as a normal APNs error document rather than a transport failure — so
// the Google dependency is gone. Stored separately from Web Push subscriptions
// (different shape, different transport), but fanned out from the same
// sendPushToUser() call sites below.
const APNS_KEY_ID = () => Deno.env.get("APNS_KEY_ID") ?? "";
const APNS_TEAM_ID = () => Deno.env.get("APNS_TEAM_ID") ?? "";
const APNS_PRIVATE_KEY = () => Deno.env.get("APNS_PRIVATE_KEY") ?? "";
// Apple's key registration can be scoped to a single environment, and such a
// key is rejected by the other host with BadEnvironmentKeyInToken rather than
// a token error. When two environment-scoped keys are issued these hold the
// sandbox pair; left unset, the primary key is used for both hosts, which is
// correct for a key registered as "Sandbox & Production".
const APNS_KEY_ID_SANDBOX = () => Deno.env.get("APNS_KEY_ID_SANDBOX") ?? "";
const APNS_PRIVATE_KEY_SANDBOX = () => Deno.env.get("APNS_PRIVATE_KEY_SANDBOX") ?? "";
const APNS_BUNDLE_ID = () => Deno.env.get("APNS_BUNDLE_ID") ?? "network.fmci.app";
// "production" for TestFlight and App Store builds, "sandbox" for development
// builds run from Xcode. A token minted under one environment is rejected by
// the other, so the send path retries across hosts before pruning anything.
const APNS_ENV = () => Deno.env.get("APNS_ENV") ?? "production";
const APNS_HOSTS: Record<string, string> = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
};

async function getUserNativeTokens(userId: string): Promise<any[]> {
  const all = await kv.get("native_push_tokens") ?? {};
  return Array.isArray(all[userId]) ? all[userId] : [];
}

async function saveUserNativeTokens(userId: string, tokens: any[]): Promise<void> {
  const all = await kv.get("native_push_tokens") ?? {};
  await kv.set("native_push_tokens", { ...all, [userId]: tokens });
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let str = "";
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlEncodeString(s: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(s));
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const b64 = pem.replace(/-----BEGIN PRIVATE KEY-----/, "").replace(/-----END PRIVATE KEY-----/, "").replace(/\s+/g, "");
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

// APNs provider tokens stay valid for an hour, and Apple rejects clients that
// re-mint them too aggressively, so signed JWTs are cached in-memory (per warm
// function instance) and refreshed well inside that window. Keyed by key id
// rather than by environment, so the two hosts share one entry when a single
// key serves both.
const cachedApnsJwts: Record<string, { jwt: string; expiresAt: number }> = {};

async function getApnsJwt(env: string): Promise<string | null> {
  const sandboxKeyId = APNS_KEY_ID_SANDBOX();
  const sandboxKey = APNS_PRIVATE_KEY_SANDBOX();
  const useSandboxKey = env === "sandbox" && sandboxKeyId !== "" && sandboxKey !== "";
  const keyId = useSandboxKey ? sandboxKeyId : APNS_KEY_ID();
  const privateKey = useSandboxKey ? sandboxKey : APNS_PRIVATE_KEY();
  const teamId = APNS_TEAM_ID();
  if (!keyId || !teamId || !privateKey) return null;

  const cached = cachedApnsJwts[keyId];
  if (cached && cached.expiresAt > Date.now()) return cached.jwt;

  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64UrlEncodeString(JSON.stringify({ alg: "ES256", kid: keyId }))}.${base64UrlEncodeString(JSON.stringify({
    iss: teamId,
    iat: now,
  }))}`;
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8", pemToPkcs8(privateKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]
  );
  // WebCrypto emits the raw r||s pair that JOSE wants, so unlike most Node-side
  // APNs libraries there's no DER signature to unwrap here.
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, cryptoKey, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${base64UrlEncodeBytes(new Uint8Array(signature))}`;
  cachedApnsJwts[keyId] = { jwt, expiresAt: Date.now() + 45 * 60 * 1000 };
  return jwt;
}

async function postToApns(host: string, jwt: string, deviceToken: string, body: string): Promise<Response> {
  return await fetch(`${host}/3/device/${deviceToken}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-topic": APNS_BUNDLE_ID(),
      "apns-push-type": "alert",
      "apns-priority": "10",
    },
    body,
  });
}

async function apnsFailureReason(res: Response): Promise<string> {
  try {
    return JSON.parse(await res.text())?.reason ?? "";
  } catch {
    return "";
  }
}

// One delivery attempt against a single environment, signed with whichever key
// that environment is configured to use. Null means "not configured".
async function attemptApnsSend(env: string, deviceToken: string, body: string): Promise<{ status: number; reason: string } | null> {
  const jwt = await getApnsJwt(env);
  if (!jwt) return null;
  const res = await postToApns(APNS_HOSTS[env], jwt, deviceToken, body);
  if (res.status === 200) {
    await res.body?.cancel();
    return { status: 200, reason: "" };
  }
  return { status: res.status, reason: await apnsFailureReason(res) };
}

function isDeadTokenResult(result: { status: number; reason: string }): boolean {
  return result.status === 410 || result.reason === "Unregistered" ||
    result.reason === "BadDeviceToken" || result.reason === "DeviceTokenNotForTopic";
}

// Returns false only for a definitive dead-token error (mirrors sendWebPush's
// 404/410 contract) so the caller can prune it; anything else (including
// "APNs isn't configured yet") is treated as transient/non-fatal.
async function sendApnsNotification(deviceToken: string, payload: { title: string; body: string; url?: string; tag?: string }): Promise<boolean> {
  const body = JSON.stringify({
    aps: { alert: { title: payload.title, body: payload.body }, sound: "default" },
    url: payload.url ?? "/",
    tag: payload.tag ?? "",
  });

  const primary = APNS_ENV() === "sandbox" ? "sandbox" : "production";
  const fallback = primary === "production" ? "sandbox" : "production";

  const first = await attemptApnsSend(primary, deviceToken, body);
  if (!first) return true;
  if (first.status === 200) return true;

  // Tokens are environment-specific and the wrong host reports the mismatch as
  // BadDeviceToken, identically to a malformed token. Retrying the opposite
  // environment — with that environment's own key — tells the two apart, so a
  // development build's token survives a production-configured deployment.
  if (first.status === 400 && first.reason === "BadDeviceToken") {
    const second = await attemptApnsSend(fallback, deviceToken, body);
    if (second) return second.status === 200 ? true : !isDeadTokenResult(second);
  }

  return !isDeadTokenResult(first);
}

async function sendPushToUser(userId: string, payload: { title: string; body: string; url?: string; tag?: string }) {
  if (payload.tag?.startsWith('group-')) {
    if ((await kv.get('group_messages_enabled')) !== 1) return;
    const { data, error } = await kvClient().from('network_member_preferences').select('group_messages').eq('user_id',userId).maybeSingle();
    if (error || data?.group_messages === false) return;
  }
  const category = payload.tag?.startsWith('group-') ? 'group_messages' : payload.tag?.startsWith('dm-') ? 'messages' : payload.tag?.startsWith('event-') ? 'ministry_events' : 'moderation';
  const { data: preferences, error: preferencesError } = await kvClient().from('network_member_preferences').select('messages,ministry_events,moderation,group_messages').eq('user_id', userId).maybeSingle();
  if (preferencesError || preferences?.[category] === false) return;
  const subs = await getUserSubscriptions(userId);
  if (subs.length > 0) {
    const survivors: any[] = [];
    for (const sub of subs) {
      try {
        const ok = await sendWebPush(sub, JSON.stringify(payload));
        if (ok) survivors.push(sub);
      } catch {
        survivors.push(sub);
      }
    }
    if (survivors.length !== subs.length) await saveUserSubscriptions(userId, survivors);
  }

  const tokens = await getUserNativeTokens(userId);
  if (tokens.length > 0) {
    const survivors: any[] = [];
    for (const t of tokens) {
      try {
        const ok = await sendApnsNotification(t.token, payload);
        if (ok) survivors.push(t);
      } catch {
        survivors.push(t);
      }
    }
    if (survivors.length !== tokens.length) await saveUserNativeTokens(userId, survivors);
  }
}

const SEED_POSTS = [
  { id: "p1", authorId: "m1", author: { name: "Apostle James Whitfield", title: "Presiding Apostle", church: "FMCI International", location: "Atlanta, GA", avatarUrl: "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=80&h=80&fit=crop&auto=format" }, body: "Grateful for each of you in this network. The kingdom is advancing because of your faithfulness and commitment to excellence in ministry.", createdAt: "2026-08-30T08:15:00Z", reactions: { "🙏": 47, "❤️": 31, "🔥": 12 }, commentCount: 18 },
  { id: "p2", authorId: "m3", author: { name: "Rev. Thomas Adeyemi", title: "Regional Director", church: "FMCI West Africa", location: "Lagos, Nigeria", avatarUrl: "https://images.unsplash.com/photo-1566753323558-f4e0952af115?w=80&h=80&fit=crop&auto=format" }, body: "Just wrapped up our West Africa leadership summit — 340 pastors gathered, three nations represented. God is doing something extraordinary on this continent.", createdAt: "2026-08-29T14:22:00Z", reactions: { "🙏": 62, "❤️": 44, "🔥": 28 }, commentCount: 34 },
  { id: "p3", authorId: "m2", author: { name: "Pastor Maria Rodriguez", title: "Senior Leader", church: "Vida Nueva Church", location: "San Antonio, TX", avatarUrl: "https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91?w=80&h=80&fit=crop&auto=format" }, body: "Our bilingual young adults ministry just hit 200 members. If you're looking for resources on multicultural ministry, I'd love to connect and share what's been working.", createdAt: "2026-08-29T09:05:00Z", reactions: { "🙏": 29, "❤️": 53, "🔥": 19 }, commentCount: 11 },
  { id: "p4", authorId: "m8", author: { name: "Bishop Clara Thompson", title: "Apostolic Bishop", church: "Apostolic Council", location: "Dallas, TX", avatarUrl: "https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?w=80&h=80&fit=crop&auto=format" }, body: "Reminder: FMCI Annual Convocation registration closes September 15th. Early bird pricing ends this Friday. Don't miss the pre-conference workshops on church planting and financial stewardship.", createdAt: "2026-08-28T16:48:00Z", reactions: { "🙏": 38, "❤️": 27, "🔥": 15 }, commentCount: 22 },
];

const SEED_ORGS = [
  { id: "org_fmci", name: "FMCI International", type: "headquarters", status: "active", location: "Atlanta, GA", website: "fmci.global", description: "The global headquarters of the Federation of Ministers & Churches International.", verified: true, memberCount: 8, features: ["verified", "messaging", "events", "resources"] },
  { id: "org_wa", name: "FMCI West Africa", type: "region", status: "active", location: "Lagos, Nigeria", website: "fmciafrica.org", description: "Regional body covering West African nations.", verified: true, memberCount: 3, features: ["verified", "messaging", "events"] },
  { id: "org_gracefellowship", name: "Grace Fellowship", type: "local_church", status: "active", location: "Nashville, TN", website: "gracefellowship.com", description: "A Spirit-filled congregation committed to community transformation.", verified: true, memberCount: 1, features: ["messaging"] },
  { id: "org_vidanueva", name: "Vida Nueva Church", type: "local_church", status: "active", location: "San Antonio, TX", website: "vidanueva.org", description: "Bilingual multicultural church reaching the Latino community.", verified: true, memberCount: 1, features: ["messaging", "events"] },
  { id: "org_cornerstone", name: "Cornerstone Fellowship", type: "local_church", status: "active", location: "Denver, CO", website: "cornerstonedenver.org", description: "A family-centered church in the heart of Denver.", verified: true, memberCount: 1, features: ["messaging"] },
  { id: "org_apostolic", name: "Apostolic Council", type: "council", status: "active", location: "Dallas, TX", website: "apostoliccouncil.org", description: "Interdenominational apostolic oversight body.", verified: true, memberCount: 1, features: ["verified", "messaging", "events", "resources"] },
  { id: "org_newlife", name: "New Life Assembly", type: "local_church", status: "pending", location: "Accra, Ghana", website: "", description: "Pentecostal assembly seeking FMCI affiliation.", verified: false, memberCount: 1, features: [] },
  { id: "org_covenant", name: "Covenant Church Abuja", type: "local_church", status: "active", location: "Abuja, Nigeria", website: "", description: "Word-based church focused on discipleship and prayer.", verified: true, memberCount: 1, features: ["messaging"] },
];

const DEFAULT_PROFILE = {
  name: "Pastor John Harris", title: "Senior Leader", church: "Grace Fellowship", location: "Nashville, TN",
  bio: "Lead Pastor at Grace Community Church. Passionate about discipleship, community outreach, and equipping the next generation of leaders.",
  avatarUrl: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=200&h=200&fit=crop&auto=format",
  coverUrl: "https://images.unsplash.com/photo-1477959858617-67f85cf4f1df?w=800&h=200&fit=crop&auto=format",
  website: "gracecommunitychurch.org", email: "john@gracecommunitychurch.org",
};

app.get(`${BASE}/health`, (c) => c.json({ status: "ok" }));

function memberStatus(user: any) {
  return user.user_metadata?.status === "suspended" ? "suspended" : user.confirmed_at ? "active" : "pending";
}

app.get(`${BASE}/members`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const users = await listAuthUsers();
  const active = users.filter((u: any) => memberStatus(u) === "active");
  const members = active
    .filter((u: any) => u.id !== caller.id && u.user_metadata?.onboarding_complete !== false)
    .map((u: any) => ({
      id: u.id,
      name: u.user_metadata?.full_name ?? u.user_metadata?.name ?? "",
      title: u.user_metadata?.title ?? "",
      church: u.user_metadata?.church ?? "",
      location: u.user_metadata?.location ?? "",
      city: u.user_metadata?.city ?? "",
      state: u.user_metadata?.state ?? "",
      country: u.user_metadata?.country ?? "",
      avatarUrl: u.user_metadata?.avatar_url ?? u.user_metadata?.avatarUrl ?? "",
      badges: u.user_metadata?.verified ? ["verified"] : [],
      callings: [],
      ministryRoles: Array.isArray(u.user_metadata?.ministryRoles) ? u.user_metadata.ministryRoles : [],
      additionalRoles: Array.isArray(u.user_metadata?.additionalRoles) ? u.user_metadata.additionalRoles : [],
      communicationPrefs: Array.isArray(u.user_metadata?.communicationPrefs) ? u.user_metadata.communicationPrefs : [],
      fmciLeadershipRole: u.user_metadata?.fmciLeadershipRole ?? "",
      memberSince: u.user_metadata?.memberSince ?? "",
      createdAt: u.created_at,
    }));
  if (c.req.query("includeTotal") === "1") return c.json({ members, activeTotal: active.length });
  return c.json(members);
});

// Called periodically by every signed-in client while the app is open —
// powers the "Active Now" sidebar widget. Not admin-gated: any signed-in
// member can see who else is currently active, same visibility as the
// member directory itself.
app.post(`${BASE}/heartbeat`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const res = await updateUserMeta(caller.id, { ...caller.user_metadata, lastActiveAt: new Date().toISOString() });
  if (!res.ok) return c.json({ error: await res.text() }, res.status);
  return c.json({ ok: true });
});

// Must be registered before the /members/:id route below — otherwise Hono
// matches "active" as the :id param and this route never gets hit.
app.get(`${BASE}/members/active`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const users = await listAuthUsers();
  const blocks = await kv.get("user_blocks") ?? {};
  const active = visibleActiveMembers(users, caller.id, blocks);
  return c.json(active);
});

app.get(`${BASE}/members/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const users = await listAuthUsers();
  const u = users.find((x: any) => x.id === id);
  if (!u) return c.json({ error: "Member not found" }, 404);
  return c.json({
    id: u.id,
    name: u.user_metadata?.full_name ?? u.user_metadata?.name ?? "",
    title: u.user_metadata?.title ?? "",
    church: u.user_metadata?.church ?? "",
    location: u.user_metadata?.location ?? "",
    avatarUrl: u.user_metadata?.avatar_url ?? u.user_metadata?.avatarUrl ?? "",
    bio: u.user_metadata?.bio ?? "",
    website: u.user_metadata?.website ?? "",
    email: u.email ?? "",
    phone: u.user_metadata?.phone ?? "",
    ministryRoles: Array.isArray(u.user_metadata?.ministryRoles) ? u.user_metadata.ministryRoles : [],
    additionalRoles: Array.isArray(u.user_metadata?.additionalRoles) ? u.user_metadata.additionalRoles : [],
    communicationPrefs: Array.isArray(u.user_metadata?.communicationPrefs) ? u.user_metadata.communicationPrefs : [],
    fmciLeadershipRole: u.user_metadata?.fmciLeadershipRole ?? "",
    memberSince: u.user_metadata?.memberSince ?? "",
    verified: !!u.user_metadata?.verified,
    joinedAt: u.created_at,
  });
});

// Fivefold roles are public only after a trusted admin reviews each request.
app.get(`${BASE}/ministry-role-requests/mine`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { data, error } = await kvClient().from("ministry_role_requests")
    .select("role,status,requested_at,reviewed_at").eq("user_id", caller.id);
  if (error) return c.json({ error: "Unable to load role requests" }, 500);
  return c.json(data);
});

app.get(`${BASE}/ministry-role-requests`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller || !["admin", "superadmin"].includes(caller.app_metadata?.role)) return c.json({ error: "Forbidden" }, 403);
  const { data, error } = await kvClient().from("ministry_role_requests").select("*").order("requested_at", { ascending: false });
  if (error) return c.json({ error: "Unable to load role requests" }, 500);
  const userIds = [...new Set((data ?? []).map((r: any) => r.user_id))];
  const users = await Promise.all(userIds.map(id => kvClient().auth.admin.getUserById(id as string)));
  const byId = new Map(users.filter(r => r.data.user).map(r => [r.data.user!.id, r.data.user!]));
  return c.json((data ?? []).map((r: any) => {
    const user = byId.get(r.user_id);
    return { userId: r.user_id, role: r.role, status: r.status, requestedAt: r.requested_at,
      name: user?.user_metadata?.full_name ?? "", email: user?.email ?? "", church: user?.user_metadata?.church ?? "" };
  }));
});

app.post(`${BASE}/ministry-role-requests/:userId/:role/:decision`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller || !["admin", "superadmin"].includes(caller.app_metadata?.role)) return c.json({ error: "Forbidden" }, 403);
  const { userId, role, decision } = c.req.param();
  if (!["approve", "deny"].includes(decision)) return c.json({ error: "Invalid decision" }, 400);
  const { data, error } = await kvClient().rpc("review_ministry_role", {
    p_admin: caller.id, p_user: userId, p_role: role, p_status: decision === "approve" ? "approved" : "denied",
  });
  if (error) return c.json({ error: "Unable to review role" }, 500);
  if (!data) return c.json({ error: "This request was withdrawn. Refresh the list." }, 409);
  return c.json({ ok: true });
});

app.post(`${BASE}/verification-requests`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  if (caller.user_metadata?.verified) return c.json({ error: "You're already verified" }, 400);
  const requests = await kv.get("verification_requests") ?? [];
  if (requests.some((r: any) => r.userId === caller.id && r.status === "pending")) {
    return c.json({ error: "You already have a pending verification request" }, 400);
  }
  const body = await c.req.json();
  const reason = String(body.reason ?? "").trim();
  if (!reason) return c.json({ error: "Please tell us why you're requesting verification" }, 400);
  const newRequest = {
    id: `vr_${Date.now()}`,
    userId: caller.id,
    name: caller.user_metadata?.full_name ?? caller.user_metadata?.name ?? "",
    avatarUrl: caller.user_metadata?.avatar_url ?? caller.user_metadata?.avatarUrl ?? "",
    email: caller.email,
    title: String(body.title ?? "").trim(),
    church: String(body.church ?? "").trim(),
    location: caller.user_metadata?.location ?? "",
    reason,
    submittedAt: new Date().toISOString(),
    status: "pending",
  };
  await kv.set("verification_requests", [...requests, newRequest]);
  return c.json(newRequest);
});

app.get(`${BASE}/verification-requests/mine`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const requests = await kv.get("verification_requests") ?? [];
  const mine = requests.filter((r: any) => r.userId === caller.id).sort((a: any, b: any) => b.submittedAt.localeCompare(a.submittedAt));
  return c.json(mine[0] ?? null);
});

app.get(`${BASE}/verification-requests`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!["superadmin", "admin"].includes(callerRole(caller))) return c.json({ error: "Forbidden" }, 403);
  const requests = await kv.get("verification_requests") ?? [];
  return c.json([...requests].sort((a: any, b: any) => b.submittedAt.localeCompare(a.submittedAt)));
});

app.post(`${BASE}/verification-requests/:id/approve`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!["superadmin", "admin"].includes(callerRole(caller))) return c.json({ error: "Forbidden" }, 403);
  const { id } = c.req.param();
  const requests = await kv.get("verification_requests") ?? [];
  const target = requests.find((r: any) => r.id === id);
  if (!target) return c.json({ error: "Request not found" }, 404);
  const userRes = await fetch(`${SUPABASE_URL()}/auth/v1/admin/users/${target.userId}`, {
    headers: { Authorization: `Bearer ${SERVICE_KEY()}`, apikey: SERVICE_KEY() },
  });
  if (userRes.ok) {
    const user = await userRes.json();
    const verification = await updateUserMeta(target.userId, { ...user.user_metadata, verified: true }, { verified: true });
    if (!verification.ok) return c.json({ error: "Unable to verify this member" }, 500);
  }
  const updated = requests.map((r: any) => r.id === id ? { ...r, status: "approved" } : r);
  await kv.set("verification_requests", updated);
  return c.json({ ok: true });
});

app.post(`${BASE}/verification-requests/:id/deny`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!["superadmin", "admin"].includes(callerRole(caller))) return c.json({ error: "Forbidden" }, 403);
  const { id } = c.req.param();
  const requests = await kv.get("verification_requests") ?? [];
  if (!requests.some((r: any) => r.id === id)) return c.json({ error: "Request not found" }, 404);
  const updated = requests.map((r: any) => r.id === id ? { ...r, status: "denied" } : r);
  await kv.set("verification_requests", updated);
  return c.json({ ok: true });
});

// `pinned` is never trusted as a stored flag — it's derived from pinnedUntil
// every time posts are read, so a 7-day pin expires on its own with no cron
// cleanup needed. isFollowing is explicitly dropped here too — retired
// along with follower functionality, but old post records from before that
// removal still have it baked in (the admin panel round-trips whatever a
// GET response shape was straight back through a PUT, and old posts were
// created with isFollowing: false stamped directly on them), so it must be
// stripped on every read rather than assumed absent from storage.
function withComputedPinned(p: any) {
  const { isFollowing, ...rest } = p;
  return { ...rest, pinned: !!p.pinnedUntil && new Date(p.pinnedUntil).getTime() > Date.now() };
}

// A post with orgId but no orgName was made by a member as themselves on a
// ministry's page (not on the ministry's behalf, which is what orgName/the
// "Official" badge signals) — resolved here so the feed can show "Posted on
// X's page" the same way it already shows "Wrote on X's wall".
function withPostedOnOrgName(p: any, orgs: any[]) {
  if (!p.orgId || p.orgName) return p;
  const org = orgs.find((o: any) => o.id === p.orgId);
  return org ? { ...p, postedOnOrgName: org.name } : p;
}

// Feed posts store raw comments as { id, authorId, text, createdAt } — this
// resolves each comment's authorName/authorAvatarUrl at read time (mirrors
// serializeBlogPost) and reports commentCount from the real array length,
// falling back to a seed post's cosmetic commentCount when it has no
// comments array at all yet.
function withComments(p: any, users: any[]) {
  const raw = Array.isArray(p.comments) ? p.comments : [];
  const commentsList = raw.map((cm: any) => {
    const cu = users.find((x: any) => x.id === cm.authorId);
    return {
      id: cm.id, authorId: cm.authorId, text: cm.text, createdAt: cm.createdAt, parentId: cm.parentId ?? null, replyToId: cm.replyToId ?? null,
      authorName: cu?.user_metadata?.full_name ?? cu?.user_metadata?.name ?? "Unknown",
      authorAvatarUrl: cu?.user_metadata?.avatar_url ?? cu?.user_metadata?.avatarUrl ?? "",
    };
  });
  const { comments: _comments, ...rest } = p;
  return { ...rest, commentsList, commentCount: Array.isArray(p.comments) ? commentsList.length : (p.commentCount ?? 0) };
}

// Moderation. App Store guideline 1.2 requires user-generated content to carry
// a way to report objectionable material and to block abusive members.
// Blocks are one-directional and silent: the blocker stops seeing the blocked
// member, and the blocked member is never told.
const REPORT_REASONS = ["spam", "harassment", "hate", "sexual", "violence", "misinformation", "other"];

// Same wording the reporter picked from in ReportModal, so the moderator's push
// and review queue name the reason exactly as the member did.
const REASON_LABELS: Record<string, string> = {
  spam: "Spam or misleading",
  harassment: "Harassment or bullying",
  hate: "Hate speech",
  sexual: "Sexual content",
  violence: "Violence or threats",
  misinformation: "False information",
  other: "Something else",
};

async function getBlockedIds(userId: string): Promise<string[]> {
  const all = await kv.get("user_blocks") ?? {};
  return Array.isArray(all[userId]) ? all[userId] : [];
}

async function saveBlockedIds(userId: string, ids: string[]): Promise<void> {
  const all = await kv.get("user_blocks") ?? {};
  await kv.set("user_blocks", { ...all, [userId]: ids });
}

// What a member has reported is hidden from them for good, whatever the
// moderators later decide about it — having flagged something as objectionable
// is reason enough never to be shown it again. Derived from content_reports so
// there is no second store to keep in step.
async function getReportedByCaller(userId: string): Promise<{ posts: Set<string>; comments: Set<string> }> {
  const reports = await kv.get("content_reports") ?? [];
  const posts = new Set<string>();
  const comments = new Set<string>();
  for (const r of reports) {
    if (r.reporterId !== userId) continue;
    if (r.targetType === "post") posts.add(r.targetId);
    else if (r.targetType === "comment") comments.add(r.targetId);
  }
  return { posts, comments };
}

// Drops what the caller should not see: a blocked member's own posts and their
// comments on posts that remain, plus anything the caller reported themselves.
// Must run before withComments(), which consumes and removes p.comments.
function withoutHidden(posts: any[], blocked: Set<string>, reported: { posts: Set<string>; comments: Set<string> }): any[] {
  if (blocked.size === 0 && reported.posts.size === 0 && reported.comments.size === 0) return posts;
  const dropComment = (cm: any) => blocked.has(cm.authorId) || reported.comments.has(cm.id);
  return posts
    .filter((p: any) => !blocked.has(p.authorId) && !reported.posts.has(p.id))
    .map((p: any) => (Array.isArray(p.comments) && p.comments.some(dropComment)
      ? { ...p, comments: p.comments.filter((cm: any) => !dropComment(cm)) }
      : p));
}

app.get(`${BASE}/posts`, async (c) => {
  const posts = await kv.get("posts") ?? SEED_POSTS;
  const caller = await getCallerUser(c.req.header("Authorization"));
  const users = await listAuthUsers();
  if (!caller) {
    const orgs = await kv.get("orgs") ?? SEED_ORGS;
    return c.json(posts.filter((p: any) => p.visibility !== "private").map((p: any) => withComments(withComputedPinned(withPostedOnOrgName(p, orgs)), users)));
  }
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  // Private posts are members-only — only visible to a caller who belongs to
  // (any role in) the post's org. Everyone else never receives them at all,
  // not even a filtered-out placeholder.
  const memberOrgIds = new Set(orgs.filter((o: any) => orgRole(o, caller.id)).map((o: any) => o.id));
  const visible = posts.filter((p: any) => p.visibility !== "private" || memberOrgIds.has(p.orgId));
  const blocked = new Set(await getBlockedIds(caller.id));
  const reported = await getReportedByCaller(caller.id);
  return c.json(await applyPostReactions(withoutHidden(visible, blocked, reported).map((p: any) => withComments(withComputedPinned(withPostedOnOrgName(p, orgs)), users)), caller.id, kvClient));
});

app.post(`${BASE}/posts`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const body = await c.req.json();
  // orgName is the "posted on behalf of" claim — only that ministry's owner,
  // admin, or superadmin-designated leader may make it. Posting
  // orgId alone (into a ministry's feed as yourself, no badge) stays open
  // to any member, matching existing behavior.
  if (body.orgName) {
    const orgs = await kv.get("orgs") ?? SEED_ORGS;
    const org = body.orgId ? orgs.find((o: any) => o.id === body.orgId) : null;
    const membership = org && Array.isArray(org.members) ? org.members.find((m: any) => m.userId === caller.id) : undefined;
    if (!org || !membership || (membership.role !== "owner" && membership.role !== "admin" && membership.canPostAsMinistry !== true)) {
      return c.json({ error: "Only that ministry's owner, admin, or designated leader can post on its behalf" }, 403);
    }
    // Pinning ("sticky for 7 days") is restricted to FMCI's own official
    // announcements — org.type "headquarters" is unique to FMCI itself, not
    // any individual ministry — same owner/admin check as posting on its
    // behalf, already verified above.
    if (body.pinned && org.type === "headquarters") {
      body.pinnedUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    }
  }
  delete body.pinned;
  if (body.visibility && !["public", "private"].includes(body.visibility)) {
    return c.json({ error: "Invalid visibility" }, 400);
  }
  // A private (members-only) post requires the caller to actually belong to
  // that ministry — any role, not just owner/admin, unlike posting *as* the
  // ministry above, which is a much higher-trust action.
  if (body.visibility === "private") {
    const orgs = await kv.get("orgs") ?? SEED_ORGS;
    const org = body.orgId ? orgs.find((o: any) => o.id === body.orgId) : null;
    if (!org || !orgRole(org, caller.id)) {
      return c.json({ error: "Only that ministry's members can post privately to it" }, 403);
    }
  }
  // Writing on another member's wall is intentionally open to anyone (like a
  // classic profile wall) — the author identity is never spoofed, only which
  // profile the post additionally appears on — so this only guards against a
  // fabricated/nonexistent id, not who's allowed to use a real one.
  if (body.wallUserId) {
    const users = await listAuthUsers();
    if (!users.some((u: any) => u.id === body.wallUserId)) {
      return c.json({ error: "wallUserId does not refer to a real user" }, 400);
    }
  }
  const posts = await kv.get("posts") ?? SEED_POSTS;
  // authorId is stamped from the verified caller, never trusted from the client —
  // it's what edit/delete ownership checks below rely on.
  const newPost = {
    id: `p${Date.now()}`, reactions: {}, commentCount: 0, createdAt: new Date().toISOString(),
    ...(body.type === "prayer" ? { prayerStatus: "unanswered" } : {}),
    ...body, authorId: caller.id,
  };
  await kv.set("posts", [newPost, ...posts]);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  return c.json(withComments(withComputedPinned(withPostedOnOrgName(newPost, orgs)), await listAuthUsers()), 201);
});

function canModifyPost(post: any, caller: any): boolean {
  if (!caller) return false;
  if (["superadmin", "admin"].includes(callerRole(caller))) return true;
  if (post.authorId) return post.authorId === caller.id;
  // Legacy posts created before authorId was stamped — fall back to name match.
  const callerName = (caller.user_metadata?.full_name ?? caller.user_metadata?.name ?? "").trim().toLowerCase();
  const postAuthor = (typeof post.author === "string" ? post.author : (post.author?.name ?? "")).trim().toLowerCase();
  return !!callerName && callerName === postAuthor;
}

app.put(`${BASE}/posts/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const body = await c.req.json();
  const posts = await kv.get("posts") ?? SEED_POSTS;
  const post = posts.find((p: any) => p.id === id);
  if (!post) return c.json({ error: "Post not found" }, 404);
  if (!canModifyPost(post, caller)) return c.json({ error: "Forbidden" }, 403);
  const updated = {
    ...post,
    // Only stamp editedAt when the actual content changed — a pure status
    // toggle (e.g. marking a prayer request answered) isn't an edit.
    ...(body.content !== undefined ? { content: body.content, editedAt: new Date().toISOString() } : {}),
    ...(body.prayerStatus !== undefined ? { prayerStatus: body.prayerStatus } : {}),
  };
  await kv.set("posts", posts.map((p: any) => p.id === id ? updated : p));
  return c.json(updated);
});

app.delete(`${BASE}/posts/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const posts = await kv.get("posts") ?? SEED_POSTS;
  const post = posts.find((p: any) => p.id === id);
  if (!post) return c.json({ error: "Post not found" }, 404);
  // A wall owner may also remove posts others wrote on their own page, same as
  // Facebook timeline moderation — separate from authorship-based edit rights.
  const isWallOwner = post.wallUserId && post.wallUserId === caller.id;
  if (!canModifyPost(post, caller) && !isWallOwner) return c.json({ error: "Forbidden" }, 403);
  await kv.set("posts", posts.filter((p: any) => p.id !== id));
  return c.json({ ok: true });
});

async function visibleFeedPost(c: any, id: string) {
  const response=await app.request(`https://internal.invalid${BASE}/posts`,{headers:{Authorization:c.req.header('Authorization')??''}});
  if(!response.ok)throw new Error('Unable to load post');
  return (await response.json() as any[]).find(p=>p.id===id);
}
app.post(`${BASE}/posts/:id/comments`, async c=>{
 const caller=await getCallerUser(c.req.header('Authorization'));if(!caller)return c.json({error:'Sign in to comment'},401);
 const {id}=c.req.param(),body=await c.req.json();const post=await visibleFeedPost(c,id);
 if(!post)return c.json({error:'Post unavailable'},404);
 if(body.parentId && !post.commentsList.some((cm:any)=>cm.id===body.parentId))return c.json({error:'Comment unavailable'},404);
 const {error}=await kvClient().rpc('write_post_comment',{p_post:id,p_user:caller.id,p_text:String(body.text??''),p_parent:body.parentId??null});
 if(error)return c.json({error:error.message},400);
 return c.json(await visibleFeedPost(c,id),201);
});
app.delete(`${BASE}/posts/:id/comments/:commentId`, async c=>{
 const caller=await getCallerUser(c.req.header('Authorization'));if(!caller)return c.json({error:'Sign in to continue'},401);
 const {id,commentId}=c.req.param();const post=await visibleFeedPost(c,id);
 if(!post?.commentsList.some((cm:any)=>cm.id===commentId))return c.json({error:'Comment unavailable'},404);
 const {error}=await kvClient().rpc('write_post_comment',{p_post:id,p_user:caller.id,p_delete:commentId,p_admin:['admin','superadmin'].includes(callerRole(caller))});
 if(error)return c.json({error:error.message},400);
 return c.json(await visibleFeedPost(c,id));
});
app.post(`${BASE}/posts/:id/comments/:commentId/react`,async c=>{
 const caller=await getCallerUser(c.req.header('Authorization'));if(!caller)return c.json({error:'Sign in to continue'},401);
 const {id,commentId}=c.req.param(),body=await c.req.json();
 if(body.reaction!==null&&!['amen','pray','heart','praise'].includes(body.reaction))return c.json({error:'Invalid reaction'},400);
 const post=await visibleFeedPost(c,id);
 if(!post?.commentsList.some((cm:any)=>cm.id===commentId))return c.json({error:'Comment unavailable'},404);
 const table=kvClient().from('network_comment_reactions');
 const {error}=body.reaction===null?await table.delete().eq('post_id',id).eq('comment_id',commentId).eq('user_id',caller.id):await table.upsert({post_id:id,comment_id:commentId,user_id:caller.id,reaction:body.reaction},{onConflict:'post_id,comment_id,user_id'});
 if(error)return c.json({error:'Unable to save reaction'},500);
 const updated=await visibleFeedPost(c,id);
 return c.json(updated.commentsList.find((cm:any)=>cm.id===commentId));
});

app.post(`${BASE}/posts/:id/react`, async (c) => {
  const caller=await getCallerUser(c.req.header('Authorization'));
  if(!caller)return c.json({error:'Sign in to react'},401);
  const {id}=c.req.param();const body=await c.req.json();
  if(body.reaction!==null&&!['amen','pray','heart'].includes(body.reaction))return c.json({error:'Invalid reaction'},400);
  const response=await app.request(`https://internal.invalid${BASE}/posts`,{headers:{Authorization:c.req.header('Authorization')??''}});
  if(!response.ok)return c.json({error:'Unable to load post'},503);
  if(!(await response.json() as any[]).some(p=>p.id===id))return c.json({error:'Post unavailable'},404);
  const table=kvClient().from('network_post_reactions');
  const {error}=body.reaction===null?await table.delete().eq('post_id',id).eq('user_id',caller.id):await table.upsert({post_id:id,user_id:caller.id,reaction:body.reaction},{onConflict:'post_id,user_id'});
  if(error)return c.json({error:'Unable to save reaction'},500);
  const raw=(await kv.get('posts')??SEED_POSTS).find((p:any)=>p.id===id);
  if(!raw)return c.json({error:'Post unavailable'},404);
  const [updated]=await applyPostReactions([raw],caller.id,kvClient);
  return c.json({reactions:updated.reactions,myReaction:updated.myReaction});
});

app.post(`${BASE}/resources/:id/react`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Sign in to react" }, 401);
  const { id } = c.req.param();
  const body = await c.req.json().catch(() => ({}));
  if (body.reaction !== null && !["amen", "pray", "heart"].includes(body.reaction)) {
    return c.json({ error: "Invalid reaction" }, 400);
  }
  const resources = await kv.get("resources") ?? [];
  const resource = resources.find((item: any) => String(item.id) === id && item.showInMainFeed !== false);
  if (!resource) return c.json({ error: "Resource unavailable" }, 404);
  const reactionId = `resource:${id}`;
  const table = kvClient().from("network_post_reactions");
  const { error } = body.reaction === null
    ? await table.delete().eq("post_id", reactionId).eq("user_id", caller.id)
    : await table.upsert({ post_id: reactionId, user_id: caller.id, reaction: body.reaction }, { onConflict: "post_id,user_id" });
  if (error) return c.json({ error: "Unable to save reaction" }, 500);
  const { data, error: totalsError } = await kvClient().rpc("post_reaction_totals", {
    p_post_ids: [reactionId],
    p_user: caller.id,
  });
  if (totalsError) return c.json({ error: "Unable to load resource reactions" }, 500);
  const totals = data?.[0];
  return c.json({
    reactions: {
      amen: Number(totals?.counts?.amen ?? 0),
      pray: Number(totals?.counts?.pray ?? 0),
      heart: Number(totals?.counts?.heart ?? 0),
    },
    myReaction: totals?.my_reaction ?? null,
  });
});

// Notifications are caller-scoped and recheck content visibility on every read.
app.get(`${BASE}/notifications`, async c => {
 const caller=await getCallerUser(c.req.header('Authorization'));
 if(!caller)return c.json({error:'Sign in to view notifications'},401);
 const {data,error}=await kvClient().from('network_reaction_notifications').select('*').eq('recipient_id',caller.id).order('created_at',{ascending:false}).limit(100);
 if(error)return c.json({error:'Unable to load notifications'},500);
 const signupResult=callerRole(caller)==='superadmin'
  ? await kvClient().from('network_signup_notifications').select('*').eq('recipient_id',caller.id).order('created_at',{ascending:false}).limit(100)
  : {data:[],error:null};
 if(signupResult.error)return c.json({error:'Unable to load signup notifications'},500);
 if(!data?.length&&!signupResult.data?.length)return c.json([]);
 const response=await app.request(`https://internal.invalid${BASE}/posts`,{headers:{Authorization:c.req.header('Authorization')??''}});
 if(!response.ok)return c.json({error:'Unable to load notification content'},503);
 const posts=await response.json() as any[],blocked=new Set(await getBlockedIds(caller.id)),users=await listAuthUsers();
 const signups=(signupResult.data??[]).flatMap((notice:any)=>{
  const member=users.find((user:any)=>user.id===notice.actor_id);
  if(!member)return [];
  return [{id:notice.id,kind:'signup',actorId:member.id,actorName:member.user_metadata?.full_name??member.user_metadata?.name??'A new member',reaction:null,createdAt:notice.created_at,readAt:notice.read_at,commentId:null,preview:'Welcome the newest member to FMCI Network.',post:null}];
 });
 return c.json([...visibleReactionNotifications(data??[],posts,blocked,users),...signups].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,100));
});
// Delete only the caller's displayed revisions; newer arrivals remain intact.
app.post(`${BASE}/notifications/clear`,async c=>{
 const caller=await getCallerUser(c.req.header('Authorization'));
 if(!caller)return c.json({error:'Sign in to continue'},401);
 const body=await c.req.json();
 if(!Array.isArray(body.items)||body.items.length>100||body.items.some((item:any)=>!item||typeof item.id!=='string'||!/^[a-f0-9-]{36}$/i.test(item.id)||typeof item.createdAt!=='string'||!Number.isFinite(Date.parse(item.createdAt))))return c.json({error:'Invalid notifications'},400);
 const tables=['network_reaction_notifications',...(callerRole(caller)==='superadmin'?['network_signup_notifications']:[])];
 for(const table of tables){
  for(const item of body.items){
   const {error}=await kvClient().from(table).delete().eq('recipient_id',caller.id).eq('id',item.id).eq('created_at',item.createdAt);
   if(error)return c.json({error:'Unable to clear notifications'},500);
  }
 }
 return c.json({ok:true});
});
app.post(`${BASE}/notifications/:id/read`,async c=>{
 const caller=await getCallerUser(c.req.header('Authorization'));
 if(!caller)return c.json({error:'Sign in to continue'},401);
 const body=await c.req.json();
 // Match the displayed revision so a concurrent new reaction remains unread.
 const {error}=await kvClient().from('network_reaction_notifications').update({read_at:new Date().toISOString()}).eq('recipient_id',caller.id).eq('id',c.req.param('id')).eq('created_at',body.createdAt);
 if(error)return c.json({error:'Unable to mark notification read'},500);
 if(callerRole(caller)==='superadmin'){
  const {error:signupError}=await kvClient().from('network_signup_notifications').update({read_at:new Date().toISOString()}).eq('recipient_id',caller.id).eq('id',c.req.param('id')).eq('created_at',body.createdAt);
  if(signupError)return c.json({error:'Unable to mark notification read'},500);
 }
 return c.json({ok:true});
});

app.get(`${BASE}/profile`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  return c.json(caller.user_metadata ?? {});
});
app.put(`${BASE}/profile`, (c) => c.json({ error: "Use your own account profile editor" }, 410));

// Used by the admin Ministries screen — unauthenticated like the rest of
// that admin data-fetching (see PUT /orgs below), but still needs member
// enrichment so the admin's member list shows real names/avatars too, not
// just the front-end's (which goes through GET /orgs/my instead).
app.get(`${BASE}/orgs`, async (c) => {
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const users = await listAuthUsers();
  const enriched = await Promise.all(orgs.map((o: any) => serializeOrg(o, "", users)));
  return c.json(enriched);
});

// Geocodes each active org's address (or city/state) once via Nominatim and
// caches successful coordinates. Failed lookups expire so temporary provider
// failures and older negative caches cannot hide ministries permanently.
app.get(`${BASE}/orgs/locations`, async (c) => {
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const active = orgs.filter((o: any) => o.status === "active");
  let changed = false;
  const results = [];
  for (const o of active) {
    const summary = { id: o.id, name: o.name, type: o.type, location: o.location, address: o.address, img: o.img, verified: o.verified };
    if (o.lat != null && o.lng != null) {
      results.push({ ...summary, lat: o.lat, lng: o.lng });
      continue;
    }
    if (geocodeOnCooldown(o)) {
      results.push({ ...summary, lat: null, lng: null });
      continue;
    }
    const queries = geocodeQueries(o);
    if (!queries.length) { results.push({ ...summary, lat: null, lng: null }); continue; }
    try {
      let geoData: any = [];
      for (let i = 0; i < queries.length; i++) {
        if (i > 0) await new Promise(r => setTimeout(r, 1100));
        const geoRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(queries[i])}`, {
          headers: { "User-Agent": "FMCI-Network-App/1.0" },
          signal: AbortSignal.timeout(8000),
        });
        if (!geoRes.ok) throw new Error(`Geocoder returned ${geoRes.status}`);
        geoData = await geoRes.json();
        if (!Array.isArray(geoData)) throw new Error("Invalid geocoder response");
        if (geoData[0]) break;
      }
      if (Array.isArray(geoData) && geoData[0]) {
        o.lat = parseFloat(geoData[0].lat);
        o.lng = parseFloat(geoData[0].lon);
        if (!Number.isFinite(o.lat) || !Number.isFinite(o.lng)) { delete o.lat; delete o.lng; throw new Error("Invalid coordinates"); }
        delete o.geocodeFailed;
        delete o.geocodeRetryAfter;
        changed = true;
        results.push({ ...summary, lat: o.lat, lng: o.lng });
      } else {
        o.geocodeFailed = true;
        o.geocodeRetryAfter = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        changed = true;
        results.push({ ...summary, lat: null, lng: null });
      }
    } catch {
      // Retry transient provider failures after a short cooldown, not permanently.
      o.geocodeFailed = true;
      o.geocodeRetryAfter = new Date(Date.now() + 60_000).toISOString();
      changed = true;
      results.push({ ...summary, lat: null, lng: null });
    }
    // Be a good citizen of Nominatim's free tier (~1 req/sec) when geocoding more than one org.
    await new Promise(r => setTimeout(r, 1100));
  }
  if (changed) await kv.set("orgs", orgs);
  return c.json(results);
});

// org.members only ever stores {userId, role, addedAt} — name/email/avatarUrl
// are resolved here from the real auth user record, same convention as
// GET /members and GET /orgs/:id/join-requests. `users` can be pre-fetched
// once by a caller that's serializing many orgs (GET /orgs/my) to avoid a
// redundant listAuthUsers() call per org; otherwise it's fetched here.
// following/followerCount/followerIds are explicitly dropped here — retired
// along with follower functionality, but some stored org records still have
// them baked in (the admin panel's PUT /orgs round-trips whatever GET /orgs
// returned, which used to include the computed following/followerCount
// fields, permanently persisting them). Stripped on every read so the API
// response is correct regardless of what got frozen into storage.
async function serializeOrg(o: any, callerId: string, users?: any[]) {
  const { following: _following, followerCount: _followerCount, followerIds: _followerIds, ...orgData } = o;
  const resolvedUsers = users ?? await listAuthUsers();
  const members = (Array.isArray(orgData.members) ? orgData.members : []).map((m: any) => {
    const u = resolvedUsers.find((x: any) => x.id === m.userId);
    return {
      ...m,
      name: u?.user_metadata?.full_name ?? u?.user_metadata?.name ?? "",
      email: u?.email ?? "",
      avatarUrl: u?.user_metadata?.avatar_url ?? u?.user_metadata?.avatarUrl ?? "",
    };
  });
  const joinRequests = Array.isArray(orgData.joinRequests) ? orgData.joinRequests : [];
  return {
    ...orgData, members,
    // Only whether *this caller* has a pending request, plus a bare count —
    // the full requester list (names) is deliberately not exposed here, that
    // would leak who's requesting to every viewer. Owner/admin fetch the
    // full list via GET /orgs/:id/join-requests instead.
    hasPendingRequest: joinRequests.some((r: any) => r.userId === callerId),
    pendingRequestCount: joinRequests.length,
  };
}

function orgRole(org: any, userId: string): string | undefined {
  return (Array.isArray(org.members) ? org.members : []).find((m: any) => m.userId === userId)?.role;
}

app.post(`${BASE}/admin/impersonation/start`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller || callerRole(caller) !== "superadmin") return c.json({ error: "Only super admins can impersonate ministry admins" }, 403);
  const body = await c.req.json().catch(() => ({}));
  const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
  const targetUserId = typeof body.targetUserId === "string" ? body.targetUserId : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!organizationId || !targetUserId) return c.json({ error: "Choose a ministry admin to impersonate" }, 400);
  if (reason.length < 10 || reason.length > 500) return c.json({ error: "Enter an audit reason between 10 and 500 characters" }, 400);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((item: any) => item.id === organizationId);
  if (!org) return c.json({ error: "Ministry not found" }, 404);
  const targetRole = orgRole(org, targetUserId);
  if (targetRole !== "admin" && targetRole !== "owner") return c.json({ error: "Only a ministry admin or owner can be impersonated" }, 400);
  if (targetUserId === caller.id) return c.json({ error: "You are already signed in as yourself" }, 400);
  const target = await getAuthUserById(targetUserId);
  if (!target || target.is_anonymous || !target.confirmed_at || target.user_metadata?.status === "suspended" || (target.banned_until && Date.parse(target.banned_until) > Date.now())) {
    return c.json({ error: "This account is unavailable for impersonation" }, 400);
  }
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = IMPERSONATION_PREFIX + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const startedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  await kv.set(`admin_impersonation:${token}`, {
    superAdminUserId: caller.id,
    targetUserId,
    organizationId,
    organizationName: org.name,
    organizationRole: targetRole,
    reason,
    startedAt,
    expiresAt,
    revokedAt: null,
  });
  return c.json({
    token,
    superAdminUserId: caller.id,
    organizationId,
    organizationName: org.name,
    organizationRole: targetRole,
    reason,
    startedAt,
    expiresAt,
    targetUser: {
      id: target.id,
      email: target.email ?? "",
      created_at: target.created_at ?? "",
      user_metadata: target.user_metadata ?? {},
      app_metadata: { ...(target.app_metadata ?? {}), role: "member" },
    },
  }, 201);
});

app.post(`${BASE}/admin/impersonation/end`, async (c) => {
  const token = (c.req.header("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token.startsWith(IMPERSONATION_PREFIX)) return c.json({ error: "No active impersonation session" }, 400);
  const session = await kv.get(`admin_impersonation:${token}`);
  if (!session) return c.json({ error: "Impersonation session not found" }, 404);
  if (!session.revokedAt) await kv.set(`admin_impersonation:${token}`, { ...session, revokedAt: new Date().toISOString() });
  return c.json({ ok: true });
});

app.put(`${BASE}/admin/orgs/:id/owner`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Only superadmins can transfer ownership" }, 403);
  const { id } = c.req.param();
  const { userId } = await c.req.json();
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === id);
  if (!org) return c.json({ error: "Ministry not found" }, 404);
  if (typeof userId !== "string" || !userId || userId === caller.id || orgRole(org, userId) !== "admin") {
    return c.json({ error: "Choose another admin of this ministry" }, 400);
  }
  const members = org.members.map((m: any) => {
    if (m.userId === userId) return { ...m, role: "owner" };
    return m.role === "owner" ? { ...m, role: "admin" } : m;
  });
  const updated = { ...org, members };
  await kv.set("orgs", orgs.map((o: any) => o.id === id ? updated : o));
  return c.json(await serializeOrg(updated, caller.id));
});

app.put(`${BASE}/admin/orgs/:id/members/:userId/leadership`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Only superadmins can designate ministry leaders" }, 403);
  const { id, userId } = c.req.param();
  const body = await c.req.json();
  if (typeof body.enabled !== "boolean") return c.json({ error: "Choose whether this member should be a ministry leader" }, 400);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === id);
  if (!org) return c.json({ error: "Ministry not found" }, 404);
  const members = Array.isArray(org.members) ? org.members : [];
  if (!members.some((m: any) => m.userId === userId)) return c.json({ error: "This person is not a member of the ministry" }, 404);
  const updated = {
    ...org,
    members: members.map((m: any) => {
      if (m.userId !== userId) return m;
      const { canPostAsMinistry: _oldDesignation, ...membership } = m;
      return body.enabled ? { ...membership, canPostAsMinistry: true } : membership;
    }),
  };
  await kv.set("orgs", orgs.map((o: any) => o.id === id ? updated : o));
  return c.json({ ok: true, userId, ministryId: id, canPostAsMinistry: body.enabled });
});

app.get(`${BASE}/orgs/my`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const users = await listAuthUsers();
  // "My Organizations" surfaces every active org on the platform, not just
  // ones the caller belongs to — membership/ownership is still tracked per
  // org (for Manage Members).
  const active = await Promise.all(
    orgs.filter((o: any) => o.status === "active").map((o: any) => serializeOrg(o, caller.id, users))
  );
  return c.json(active);
});

// Every user is inherently part of FMCI itself — called once per session on
// app load, idempotent, so it's safe to call repeatedly.
app.post(`${BASE}/orgs/fmci-bootstrap`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const fmci = orgs.find((o: any) => o.id === "org_fmci");
  if (!fmci) return c.json({ ok: true });
  const members = Array.isArray(fmci.members) ? fmci.members : [];
  const needsMember = !members.some((m: any) => m.userId === caller.id);
  if (!needsMember) return c.json(await serializeOrg(fmci, caller.id));
  const updated = {
    ...fmci,
    members: [...members, { userId: caller.id, role: "member", addedAt: new Date().toISOString() }],
  };
  await kv.set("orgs", orgs.map((o: any) => o.id === "org_fmci" ? updated : o));
  return c.json(await serializeOrg(updated, caller.id));
});

app.post(`${BASE}/orgs`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const body = await c.req.json();
  if (!body.name || !String(body.name).trim()) return c.json({ error: "Organization name is required" }, 400);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const newOrg = {
    id: `org_${Date.now()}`,
    name: String(body.name).trim(),
    type: body.type ?? "church",
    description: body.description ?? "",
    location: body.location ?? "",
    city: String(body.city ?? "").trim(),
    state: String(body.state ?? "").trim(),
    country: String(body.country ?? "").trim(),
    address: body.address ?? "",
    website: body.website ?? "",
    img: body.img ?? "",
    verified: false,
    status: "active",
    features: [],
    createdAt: new Date().toISOString(),
    // Creator becomes owner immediately.
    members: [{ userId: caller.id, role: "owner", addedAt: new Date().toISOString() }],
  };
  await kv.set("orgs", [newOrg, ...orgs]);
  return c.json(await serializeOrg(newOrg, caller.id), 201);
});

app.patch(`${BASE}/orgs/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === id);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const myRole = orgRole(org, caller.id);
  const isPlatformAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (myRole !== "owner" && myRole !== "admin" && !isPlatformAdmin) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  if (!body.name || !String(body.name).trim()) return c.json({ error: "Organization name is required" }, 400);
  const locationChanged = body.location !== org.location || body.address !== org.address;
  const updated = {
    ...org,
    name: String(body.name).trim(),
    type: body.type ?? org.type,
    description: body.description ?? "",
    location: body.location ?? "",
    city: String(body.city ?? (body.location === org.location ? org.city ?? "" : "")).trim(),
    state: String(body.state ?? (body.location === org.location ? org.state ?? "" : "")).trim(),
    country: String(body.country ?? (body.location === org.location ? org.country ?? "" : "")).trim(),
    address: body.address ?? "",
    website: body.website ?? "",
    img: body.img ?? "",
  };
  if (locationChanged) { delete updated.lat; delete updated.lng; delete updated.geocodeFailed; delete updated.geocodeRetryAfter; }
  await kv.set("orgs", orgs.map((o: any) => o.id === id ? updated : o));
  return c.json(await serializeOrg(updated, caller.id));
});

app.post(`${BASE}/orgs/:id/members`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const { userId, role } = await c.req.json();
  if (!userId || !["admin", "moderator"].includes(role)) return c.json({ error: "userId and a valid role are required" }, 400);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === id);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const myRole = orgRole(org, caller.id);
  if (myRole !== "owner" && myRole !== "admin") return c.json({ error: "Forbidden" }, 403);
  const members = Array.isArray(org.members) ? org.members : [];
  if (members.some((m: any) => m.userId === userId)) return c.json({ error: "Already a member" }, 400);
  const updated = { ...org, members: [...members, { userId, role, addedAt: new Date().toISOString() }] };
  await kv.set("orgs", orgs.map((o: any) => o.id === id ? updated : o));
  return c.json(await serializeOrg(updated, caller.id));
});

app.delete(`${BASE}/orgs/:id/members/:userId`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id, userId } = c.req.param();
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === id);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const myRole = orgRole(org, caller.id);
  if (myRole !== "owner" && myRole !== "admin") return c.json({ error: "Forbidden" }, 403);
  const target = (Array.isArray(org.members) ? org.members : []).find((m: any) => m.userId === userId);
  if (target?.role === "owner") return c.json({ error: "Cannot remove the owner" }, 400);
  const updated = { ...org, members: (org.members ?? []).filter((m: any) => m.userId !== userId) };
  await kv.set("orgs", orgs.map((o: any) => o.id === id ? updated : o));
  return c.json(await serializeOrg(updated, caller.id));
});

app.post(`${BASE}/orgs/:id/request-join`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === id);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (orgRole(org, caller.id)) return c.json({ error: "Already a member" }, 400);
  const joinRequests = Array.isArray(org.joinRequests) ? org.joinRequests : [];
  if (joinRequests.some((r: any) => r.userId === caller.id)) return c.json(await serializeOrg(org, caller.id));
  const updated = { ...org, joinRequests: [...joinRequests, { userId: caller.id, requestedAt: new Date().toISOString() }] };
  await kv.set("orgs", orgs.map((o: any) => o.id === id ? updated : o));
  return c.json(await serializeOrg(updated, caller.id));
});

app.get(`${BASE}/orgs/:id/join-requests`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === id);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const myRole = orgRole(org, caller.id);
  if (myRole !== "owner" && myRole !== "admin") return c.json({ error: "Forbidden" }, 403);
  const joinRequests = Array.isArray(org.joinRequests) ? org.joinRequests : [];
  const users = await listAuthUsers();
  const resolved = joinRequests.map((r: any) => {
    const u = users.find((x: any) => x.id === r.userId);
    return {
      userId: r.userId,
      requestedAt: r.requestedAt,
      name: u?.user_metadata?.full_name ?? u?.user_metadata?.name ?? "",
      avatarUrl: u?.user_metadata?.avatar_url ?? u?.user_metadata?.avatarUrl ?? "",
    };
  });
  return c.json(resolved);
});

app.post(`${BASE}/orgs/:id/join-requests/:userId/approve`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id, userId } = c.req.param();
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === id);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const myRole = orgRole(org, caller.id);
  if (myRole !== "owner" && myRole !== "admin") return c.json({ error: "Forbidden" }, 403);
  const joinRequests = (Array.isArray(org.joinRequests) ? org.joinRequests : []).filter((r: any) => r.userId !== userId);
  const members = Array.isArray(org.members) ? org.members : [];
  const updated = {
    ...org, joinRequests,
    members: members.some((m: any) => m.userId === userId) ? members : [...members, { userId, role: "member", addedAt: new Date().toISOString() }],
  };
  await kv.set("orgs", orgs.map((o: any) => o.id === id ? updated : o));
  return c.json(await serializeOrg(updated, caller.id));
});

app.post(`${BASE}/orgs/:id/join-requests/:userId/deny`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id, userId } = c.req.param();
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === id);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const myRole = orgRole(org, caller.id);
  if (myRole !== "owner" && myRole !== "admin") return c.json({ error: "Forbidden" }, 403);
  const updated = { ...org, joinRequests: (Array.isArray(org.joinRequests) ? org.joinRequests : []).filter((r: any) => r.userId !== userId) };
  await kv.set("orgs", orgs.map((o: any) => o.id === id ? updated : o));
  return c.json(await serializeOrg(updated, caller.id));
});

// Events created before startDate/startTime existed only had date/time —
// fall back to those at read time rather than migrating stored data. Used
// by both the authenticated and unauthenticated GET /events branches, since
// the unauthenticated one doesn't otherwise call serializeEvent.
function normalizeEventDates(e: any) {
  return {
    ...e,
    startDate: e.startDate ?? e.date ?? "",
    startTime: e.startTime ?? e.time ?? "",
    endDate: e.endDate ?? "",
    endTime: e.endTime ?? "",
  };
}

function serializeEvent(e: any, callerId: string, users: any[]) {
  const going = Array.isArray(e.going) ? e.going : [];
  const interested = Array.isArray(e.interested) ? e.interested : [];
  return withComments({
    ...normalizeEventDates(e),
    attending: going.length, interestedCount: interested.length, isGoing: going.includes(callerId), isInterested: interested.includes(callerId),
  }, users);
}

app.get(`${BASE}/events`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  const events = await kv.get("events") ?? [];
  const users = await listAuthUsers();
  if (!caller) return c.json(events.filter((e: any) => e.visibility !== "private").map((e: any) => withComments(normalizeEventDates(e), users)));
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const memberOrgIds = new Set(orgs.filter((o: any) => orgRole(o, caller.id)).map((o: any) => o.id));
  const visible = events.filter((e: any) => e.visibility !== "private" || memberOrgIds.has(e.orgId));
  return c.json(visible.map((e: any) => serializeEvent(e, caller.id, users)));
});

app.post(`${BASE}/events`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const body = await c.req.json();
  if (!body.title || !String(body.title).trim()) return c.json({ error: "Event title is required" }, 400);
  // An event posted on behalf of a ministry requires being that ministry's
  // owner/admin — anyone can create a personal (non-org) event.
  let hostOrg: any = null;
  if (body.orgId) {
    const orgs = await kv.get("orgs") ?? SEED_ORGS;
    hostOrg = orgs.find((o: any) => o.id === body.orgId);
    const myRole = hostOrg ? orgRole(hostOrg, caller.id) : undefined;
    if (!hostOrg || (myRole !== "owner" && myRole !== "admin")) {
      return c.json({ error: "Only that ministry's owner or admin can post events on its behalf" }, 403);
    }
  }
  if (body.visibility && !["public", "private"].includes(body.visibility)) {
    return c.json({ error: "Invalid visibility" }, 400);
  }
  // A recurring meeting occurrence may link back to its Meeting Series hub —
  // only allowed when both belong to the same ministry, so a series can't be
  // used to pull an occurrence into a different ministry's discussion history.
  let seriesId: string | null = null;
  if (body.seriesId) {
    const series = (await kv.get("meeting_series") ?? []).find((s: any) => s.id === body.seriesId);
    if (!series || series.orgId !== body.orgId) {
      return c.json({ error: "seriesId must refer to a series hosted by the same ministry" }, 400);
    }
    seriesId = series.id;
  }
  const events = await kv.get("events") ?? [];
  const newEvent = {
    id: `e${Date.now()}`,
    title: String(body.title).trim(),
    host: body.host ?? "",
    orgId: body.orgId ?? null,
    orgName: body.orgName ?? null,
    seriesId,
    startDate: body.startDate ?? "",
    startTime: body.startTime ?? "",
    endDate: body.endDate ?? "",
    endTime: body.endTime ?? "",
    location: body.location ?? "",
    isRemote: !!body.isRemote,
    zoomLink: body.zoomLink ?? "",
    zoomPassword: body.zoomPassword ?? "",
    img: body.img ?? "",
    infoUrl: body.infoUrl ?? "",
    type: body.type ?? "Conference",
    access: body.access ?? "Open to all",
    price: body.price ?? "Free",
    speakers: Array.isArray(body.speakers) ? body.speakers.filter(Boolean) : [],
    official: !!body.official,
    visibility: body.orgId && body.visibility === "private" ? "private" : "public",
    createdBy: caller.id,
    createdAt: new Date().toISOString(),
    going: [caller.id],
    interested: [],
    comments: [],
  };
  await kv.set("events", [newEvent, ...events]);
  // Fire-and-forget, same as the DM push in POST /conversations/:id/messages
  // — never delays or fails the event creation itself. Only that ministry's
  // members are notified (not the whole platform, not just followers), and
  // never the creator about their own event. Personal (non-org) events don't
  // notify anyone — there's no membership list to notify for those.
  if (hostOrg) {
    const members = Array.isArray(hostOrg.members) ? hostOrg.members : [];
    for (const m of members) {
      if (m.userId === caller.id) continue;
      sendPushToUser(m.userId, {
        title: `New event from ${hostOrg.name}`,
        body: newEvent.title,
        url: "/",
        tag: `event-${newEvent.id}`,
      }).catch(() => {});
    }
  }
  return c.json(serializeEvent(newEvent, caller.id, await listAuthUsers()), 201);
});

app.post(`${BASE}/events/:id/rsvp`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const { status } = await c.req.json(); // "going" | "interested" | null
  const events = await kv.get("events") ?? [];
  const event = events.find((e: any) => e.id === id);
  if (!event) return c.json({ error: "Event not found" }, 404);
  const going = (Array.isArray(event.going) ? event.going : []).filter((u: string) => u !== caller.id);
  const interested = (Array.isArray(event.interested) ? event.interested : []).filter((u: string) => u !== caller.id);
  if (status === "going") going.push(caller.id);
  else if (status === "interested") interested.push(caller.id);
  const updated = { ...event, going, interested };
  await kv.set("events", events.map((e: any) => e.id === id ? updated : e));
  return c.json(serializeEvent(updated, caller.id, await listAuthUsers()));
});

app.post(`${BASE}/events/:id/comments`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const body = await c.req.json();
  const text = String(body.text ?? "").trim();
  if (!text) return c.json({ error: "Comment text is required" }, 400);
  const events = await kv.get("events") ?? [];
  const event = events.find((e: any) => e.id === id);
  if (!event) return c.json({ error: "Event not found" }, 404);
  if (event.visibility === "private") {
    const orgs = await kv.get("orgs") ?? SEED_ORGS;
    const org = orgs.find((o: any) => o.id === event.orgId);
    if (!org || !orgRole(org, caller.id)) return c.json({ error: "Only that ministry's members can discuss this event" }, 403);
  }
  const comments = Array.isArray(event.comments) ? event.comments : [];
  const newComment = { id: `ec${Date.now()}`, authorId: caller.id, text, createdAt: new Date().toISOString() };
  const updated = { ...event, comments: [...comments, newComment] };
  await kv.set("events", events.map((e: any) => e.id === id ? updated : e));
  return c.json(serializeEvent(updated, caller.id, await listAuthUsers()), 201);
});

app.delete(`${BASE}/events/:id/comments/:commentId`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id, commentId } = c.req.param();
  const events = await kv.get("events") ?? [];
  const event = events.find((e: any) => e.id === id);
  if (!event) return c.json({ error: "Event not found" }, 404);
  const comments = Array.isArray(event.comments) ? event.comments : [];
  const comment = comments.find((cm: any) => cm.id === commentId);
  if (!comment) return c.json({ error: "Comment not found" }, 404);
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (comment.authorId !== caller.id && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  const updated = { ...event, comments: comments.filter((cm: any) => cm.id !== commentId) };
  await kv.set("events", events.map((e: any) => e.id === id ? updated : e));
  return c.json(serializeEvent(updated, caller.id, await listAuthUsers()));
});

app.patch(`${BASE}/events/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const events = await kv.get("events") ?? [];
  const event = events.find((e: any) => e.id === id);
  if (!event) return c.json({ error: "Event not found" }, 404);
  const isCreator = event.createdBy === caller.id;
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (!isCreator && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  if (body.title !== undefined && !String(body.title).trim()) return c.json({ error: "Event title is required" }, 400);
  const EDITABLE_FIELDS = ["title", "startDate", "startTime", "endDate", "endTime", "location", "isRemote", "zoomLink", "zoomPassword", "img", "infoUrl", "type", "access", "price", "speakers"];
  const patch: Record<string, unknown> = {};
  for (const f of EDITABLE_FIELDS) {
    if (body[f] !== undefined) patch[f] = f === "title" ? String(body[f]).trim() : f === "isRemote" ? !!body[f] : body[f];
  }
  if (isAdmin && body.official !== undefined) patch.official = !!body.official;
  if (body.visibility !== undefined) {
    if (!["public", "private"].includes(body.visibility)) return c.json({ error: "Invalid visibility" }, 400);
    if (body.visibility === "private" && !event.orgId) return c.json({ error: "Only a ministry event can be members-only" }, 400);
    patch.visibility = body.visibility;
  }
  if (body.seriesId !== undefined) {
    if (!body.seriesId) {
      patch.seriesId = null;
    } else {
      const series = (await kv.get("meeting_series") ?? []).find((s: any) => s.id === body.seriesId);
      if (!series || series.orgId !== event.orgId) {
        return c.json({ error: "seriesId must refer to a series hosted by the same ministry" }, 400);
      }
      patch.seriesId = series.id;
    }
  }
  const updated = { ...event, ...patch, editedAt: new Date().toISOString() };
  await kv.set("events", events.map((e: any) => e.id === id ? updated : e));
  return c.json(serializeEvent(updated, caller.id, await listAuthUsers()));
});

app.delete(`${BASE}/events/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const events = await kv.get("events") ?? [];
  const event = events.find((e: any) => e.id === id);
  if (!event) return c.json({ error: "Event not found" }, 404);
  const isCreator = event.createdBy === caller.id;
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (!isCreator && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  await kv.set("events", events.filter((e: any) => e.id !== id));
  return c.json({ ok: true });
});

// Meeting Series — a stable, bookmarkable hub for a recurring meeting (a
// weekly prayer call, a monthly strategy meeting). It's not a duplicate
// calendar entry: individual Events opt into a series via their own
// seriesId, and the series page is just the index of those occurrences plus
// each one's discussion thread, so a recurring meeting's history stays
// findable in one place instead of scattered across independent events.
function serializeMeetingSeries(s: any, events: any[], callerId: string, users: any[]) {
  const occurrences = events
    .filter((e: any) => e.seriesId === s.id)
    .map((e: any) => serializeEvent(e, callerId, users))
    .sort((a: any, b: any) => (b.startDate || "").localeCompare(a.startDate || ""));
  return { ...s, occurrenceCount: occurrences.length, occurrences };
}

app.get(`${BASE}/meeting-series`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  const series = await kv.get("meeting_series") ?? [];
  const events = await kv.get("events") ?? [];
  const users = await listAuthUsers();
  if (!caller) return c.json(series.filter((s: any) => s.visibility !== "private").map((s: any) => serializeMeetingSeries(s, events, "", users)));
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const memberOrgIds = new Set(orgs.filter((o: any) => orgRole(o, caller.id)).map((o: any) => o.id));
  const visible = series.filter((s: any) => s.visibility !== "private" || memberOrgIds.has(s.orgId));
  return c.json(visible.map((s: any) => serializeMeetingSeries(s, events, caller.id, users)));
});

app.get(`${BASE}/meeting-series/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  const { id } = c.req.param();
  const series = (await kv.get("meeting_series") ?? []).find((s: any) => s.id === id);
  if (!series) return c.json({ error: "Series not found" }, 404);
  if (series.visibility === "private") {
    if (!caller) return c.json({ error: "Must be signed in" }, 401);
    const orgs = await kv.get("orgs") ?? SEED_ORGS;
    const org = orgs.find((o: any) => o.id === series.orgId);
    if (!org || !orgRole(org, caller.id)) return c.json({ error: "Forbidden" }, 403);
  }
  const events = await kv.get("events") ?? [];
  return c.json(serializeMeetingSeries(series, events, caller?.id ?? "", await listAuthUsers()));
});

app.post(`${BASE}/meeting-series`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const body = await c.req.json();
  if (!body.title || !String(body.title).trim()) return c.json({ error: "Series title is required" }, 400);
  if (!body.orgId) return c.json({ error: "orgId is required" }, 400);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === body.orgId);
  const myRole = org ? orgRole(org, caller.id) : undefined;
  if (!org || (myRole !== "owner" && myRole !== "admin")) {
    return c.json({ error: "Only that ministry's owner or admin can create a meeting series for it" }, 403);
  }
  if (body.visibility && !["public", "private"].includes(body.visibility)) {
    return c.json({ error: "Invalid visibility" }, 400);
  }
  const series = await kv.get("meeting_series") ?? [];
  const newSeries = {
    id: `ms${Date.now()}`,
    title: String(body.title).trim(),
    description: body.description ?? "",
    orgId: body.orgId,
    orgName: org.name,
    cadence: body.cadence ?? "",
    location: body.location ?? "",
    zoomLink: body.zoomLink ?? "",
    zoomPassword: body.zoomPassword ?? "",
    visibility: body.visibility === "private" ? "private" : "public",
    createdBy: caller.id,
    createdAt: new Date().toISOString(),
  };
  await kv.set("meeting_series", [newSeries, ...series]);
  return c.json(serializeMeetingSeries(newSeries, await kv.get("events") ?? [], caller.id, await listAuthUsers()), 201);
});

app.patch(`${BASE}/meeting-series/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const series = await kv.get("meeting_series") ?? [];
  const item = series.find((s: any) => s.id === id);
  if (!item) return c.json({ error: "Series not found" }, 404);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === item.orgId);
  const myRole = org ? orgRole(org, caller.id) : undefined;
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (myRole !== "owner" && myRole !== "admin" && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  if (body.title !== undefined && !String(body.title).trim()) return c.json({ error: "Series title is required" }, 400);
  const EDITABLE_FIELDS = ["title", "description", "cadence", "location", "zoomLink", "zoomPassword"];
  const patch: Record<string, unknown> = {};
  for (const f of EDITABLE_FIELDS) {
    if (body[f] !== undefined) patch[f] = f === "title" ? String(body[f]).trim() : body[f];
  }
  if (body.visibility !== undefined) {
    if (!["public", "private"].includes(body.visibility)) return c.json({ error: "Invalid visibility" }, 400);
    patch.visibility = body.visibility;
  }
  const updated = { ...item, ...patch };
  await kv.set("meeting_series", series.map((s: any) => s.id === id ? updated : s));
  return c.json(serializeMeetingSeries(updated, await kv.get("events") ?? [], caller.id, await listAuthUsers()));
});

app.delete(`${BASE}/meeting-series/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const series = await kv.get("meeting_series") ?? [];
  const item = series.find((s: any) => s.id === id);
  if (!item) return c.json({ error: "Series not found" }, 404);
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  const org = orgs.find((o: any) => o.id === item.orgId);
  const myRole = org ? orgRole(org, caller.id) : undefined;
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (myRole !== "owner" && myRole !== "admin" && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  // Unlink (not delete) any occurrences still pointing at this series, so
  // deleting the hub doesn't silently orphan calendar events or their threads.
  const events = await kv.get("events") ?? [];
  await kv.set("events", events.map((e: any) => e.seriesId === id ? { ...e, seriesId: null } : e));
  await kv.set("meeting_series", series.filter((s: any) => s.id !== id));
  return c.json({ ok: true });
});

app.get(`${BASE}/resources`, async (c) => {
  const resources = await kv.get("resources") ?? [];
  return c.json(resources);
});

const DEFAULT_RESOURCE_CATEGORIES = ["Apostolic Teaching", "Leadership", "Prayer", "Missions", "Marketplace", "Discipleship"];

async function getResourceCategories(): Promise<string[]> {
  const saved = await kv.get("resource_categories");
  if (Array.isArray(saved)) return saved;
  const resources = await kv.get("resources") ?? [];
  const seen = new Set<string>();
  const categories = [...DEFAULT_RESOURCE_CATEGORIES, ...resources.map((r: any) => String(r.category ?? ""))]
    .map((name: string) => name.trim())
    .filter((name: string) => {
      const key = name.toLocaleLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  await kv.set("resource_categories", categories);
  return categories;
}

function findResourceCategory(categories: string[], value: unknown): string | undefined {
  const normalized = String(value ?? "").trim().toLocaleLowerCase();
  return categories.find((category) => category.toLocaleLowerCase() === normalized);
}

app.get(`${BASE}/resource-categories`, async (c) => {
  return c.json(await getResourceCategories());
});

app.post(`${BASE}/resource-categories`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  const category = String(body.category ?? "").trim();
  if (!category) return c.json({ error: "Category name is required" }, 400);
  if (category.length > 60) return c.json({ error: "Category name must be 60 characters or fewer" }, 400);
  const categories = await getResourceCategories();
  if (findResourceCategory(categories, category)) return c.json({ error: "That category already exists" }, 409);
  const updated = [...categories, category];
  await kv.set("resource_categories", updated);
  return c.json(updated, 201);
});

app.delete(`${BASE}/resource-categories`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  const categories = await getResourceCategories();
  const category = findResourceCategory(categories, body.category);
  if (!category) return c.json({ error: "Category not found" }, 404);
  const resources = await kv.get("resources") ?? [];
  const inUse = resources.filter((resource: any) => String(resource.category ?? "").trim().toLocaleLowerCase() === category.toLocaleLowerCase()).length;
  if (inUse) return c.json({ error: `Reassign ${inUse} resource${inUse === 1 ? "" : "s"} before removing this category`, inUse }, 409);
  const updated = categories.filter((name) => name !== category);
  await kv.set("resource_categories", updated);
  return c.json(updated);
});

app.post(`${BASE}/resources`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const body = await c.req.json();
  if (!body.title || !String(body.title).trim()) return c.json({ error: "Resource title is required" }, 400);
  const categories = await getResourceCategories();
  const category = findResourceCategory(categories, body.category ?? "Discipleship");
  if (!category) return c.json({ error: "Select a valid resource category" }, 400);
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  // Admins can publish a resource on behalf of FMCI itself rather than
  // their own account — no individual owner, only admins can edit/delete it.
  const unattributed = isAdmin && body.unattributed === true;
  const resources = await kv.get("resources") ?? [];
  const newResource = {
    id: `r${Date.now()}`,
    title: String(body.title).trim(),
    author: body.author ?? "",
    type: ["Book", "Video", "Podcast"].includes(body.type) ? body.type : "Book",
    category,
    description: body.description ?? "",
    tags: Array.isArray(body.tags) ? body.tags.filter(Boolean) : [],
    img: body.img ?? "",
    url: body.url ?? "",
    recommended: false,
    showInMainFeed: body.showInMainFeed !== false,
    rating: 0,
    reviews: 0,
    reviewList: [],
    createdBy: unattributed ? null : caller.id,
    submittedByName: unattributed ? "" : (body.submittedByName ?? ""),
    createdAt: new Date().toISOString(),
  };
  await kv.set("resources", [newResource, ...resources]);
  return c.json(newResource, 201);
});

function recomputeResourceRating(resource: any) {
  const list = Array.isArray(resource.reviewList) ? resource.reviewList : [];
  const reviews = list.length;
  const rating = reviews ? Math.round((list.reduce((sum: number, r: any) => sum + r.rating, 0) / reviews) * 10) / 10 : 0;
  return { ...resource, reviewList: list, reviews, rating };
}

app.post(`${BASE}/resources/:id/reviews`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const resources = await kv.get("resources") ?? [];
  const resource = resources.find((r: any) => r.id === id);
  if (!resource) return c.json({ error: "Resource not found" }, 404);
  const body = await c.req.json();
  const rating = Number(body.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) return c.json({ error: "Rating must be between 1 and 5" }, 400);
  const reviewerName = body.reviewerName ?? "";
  const existingList = Array.isArray(resource.reviewList) ? resource.reviewList : [];
  // One review per user — re-reviewing edits the existing entry rather than piling up duplicates.
  const withoutMine = existingList.filter((r: any) => r.userId !== caller.id);
  const myReview = {
    id: `rev${Date.now()}`, userId: caller.id, reviewerName,
    rating, comment: String(body.comment ?? "").trim(), createdAt: new Date().toISOString(),
  };
  const updated = recomputeResourceRating({ ...resource, reviewList: [myReview, ...withoutMine] });
  await kv.set("resources", resources.map((r: any) => r.id === id ? updated : r));
  return c.json(updated);
});

app.delete(`${BASE}/resources/:id/reviews/:reviewId`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id, reviewId } = c.req.param();
  const resources = await kv.get("resources") ?? [];
  const resource = resources.find((r: any) => r.id === id);
  if (!resource) return c.json({ error: "Resource not found" }, 404);
  const list = Array.isArray(resource.reviewList) ? resource.reviewList : [];
  const review = list.find((r: any) => r.id === reviewId);
  if (!review) return c.json({ error: "Review not found" }, 404);
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (review.userId !== caller.id && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  const updated = recomputeResourceRating({ ...resource, reviewList: list.filter((r: any) => r.id !== reviewId) });
  await kv.set("resources", resources.map((r: any) => r.id === id ? updated : r));
  return c.json(updated);
});

app.patch(`${BASE}/resources/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const resources = await kv.get("resources") ?? [];
  const resource = resources.find((r: any) => r.id === id);
  if (!resource) return c.json({ error: "Resource not found" }, 404);
  const isCreator = resource.createdBy === caller.id;
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (!isCreator && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  if (body.title !== undefined && !String(body.title).trim()) return c.json({ error: "Resource title is required" }, 400);
  const categories = body.category !== undefined ? await getResourceCategories() : [];
  const category = body.category !== undefined ? findResourceCategory(categories, body.category) : undefined;
  if (body.category !== undefined && !category) return c.json({ error: "Select a valid resource category" }, 400);
  if (body.showInMainFeed !== undefined && typeof body.showInMainFeed !== "boolean") return c.json({ error: "Invalid main feed visibility" }, 400);
  const EDITABLE_FIELDS = ["title", "author", "type", "category", "description", "tags", "img", "url", "submittedByName", "showInMainFeed"];
  const patch: Record<string, unknown> = {};
  for (const f of EDITABLE_FIELDS) {
    if (body[f] !== undefined) patch[f] = f === "title" ? String(body[f]).trim() : f === "category" ? category : body[f];
  }
  if (isAdmin && body.recommended !== undefined) patch.recommended = !!body.recommended;
  // Admin-only: reassign ownership to/from FMCI itself (no individual owner).
  if (isAdmin && body.unattributed === true) { patch.createdBy = null; patch.submittedByName = ""; }
  if (isAdmin && body.unattributed === false && !resource.createdBy) { patch.createdBy = caller.id; }
  const updated = { ...resource, ...patch, editedAt: new Date().toISOString() };
  await kv.set("resources", resources.map((r: any) => r.id === id ? updated : r));
  return c.json(updated);
});

app.delete(`${BASE}/resources/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const resources = await kv.get("resources") ?? [];
  const resource = resources.find((r: any) => r.id === id);
  if (!resource) return c.json({ error: "Resource not found" }, 404);
  const isCreator = resource.createdBy === caller.id;
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (!isCreator && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  await kv.set("resources", resources.filter((r: any) => r.id !== id));
  return c.json({ ok: true });
});

// ── Blog ─────────────────────────────────────────────────────────────────
const BLOG_TAGS = ["Leadership", "Prophetic", "Creative", "Marketplace", "Newsletter", "Missions", "Discipleship", "Testimony", "Youth"];
const BLOG_BLOCK_TYPES = ["heading", "paragraph", "image", "link", "quote"];

function sanitizeBlogUrl(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function sanitizeBlogBlocks(blocks: any): any[] {
  if (!Array.isArray(blocks)) return [];
  return blocks
    .filter((b: any) => b && BLOG_BLOCK_TYPES.includes(b.type))
    .map((b: any) => b.type === "image"
      ? { type: "image", url: String(b.url ?? ""), caption: String(b.caption ?? "") }
      : b.type === "link"
        ? { type: "link", label: String(b.label ?? "").trim(), url: sanitizeBlogUrl(b.url) }
        : { type: b.type, text: String(b.text ?? "") });
}

const BLOG_REACTION_TYPES = ["amen", "pray", "heart"];

// Reactions are per-user toggleable (arrays of userIds, like event RSVPs),
// not the increment-only counters posts use — a blog reaction can be
// switched or removed, and myReaction reflects the caller's own state.
// Comments are resolved to real name/avatar at read time, same convention
// as the post author itself, never trusted from the client.
function serializeBlogPost(p: any, callerId: string, users: any[]) {
  const u = users.find((x: any) => x.id === p.authorId);
  const reactions = p.reactions && typeof p.reactions === "object" ? p.reactions : {};
  const amen = Array.isArray(reactions.amen) ? reactions.amen : [];
  const pray = Array.isArray(reactions.pray) ? reactions.pray : [];
  const heart = Array.isArray(reactions.heart) ? reactions.heart : [];
  const comments = (Array.isArray(p.comments) ? p.comments : []).map((cm: any) => {
    const cu = users.find((x: any) => x.id === cm.authorId);
    return {
      ...cm,
      authorName: cu?.user_metadata?.full_name ?? cu?.user_metadata?.name ?? "Unknown",
      authorAvatarUrl: cu?.user_metadata?.avatar_url ?? cu?.user_metadata?.avatarUrl ?? "",
    };
  });
  return {
    ...p,
    authorName: p.authorAsFmci ? "FMCI" : u?.user_metadata?.full_name ?? u?.user_metadata?.name ?? "Unknown",
    authorAvatarUrl: p.authorAsFmci ? "" : u?.user_metadata?.avatar_url ?? u?.user_metadata?.avatarUrl ?? "",
    reactionCounts: { amen: amen.length, pray: pray.length, heart: heart.length },
    myReaction: amen.includes(callerId) ? "amen" : pray.includes(callerId) ? "pray" : heart.includes(callerId) ? "heart" : null,
    comments,
    commentCount: comments.length,
  };
}

app.get(`${BASE}/blog-posts`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  const posts = await kv.get("blog_posts") ?? [];
  const users = await listAuthUsers();
  return c.json(posts.map((p: any) => serializeBlogPost(p, caller?.id ?? "", users)));
});

app.post(`${BASE}/blog-posts`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const body = await c.req.json();
  if (!body.title || !String(body.title).trim()) return c.json({ error: "Title is required" }, 400);
  if (body.authorAsFmci === true && callerRole(caller) !== "superadmin") return c.json({ error: "Only super admins can publish as FMCI" }, 403);
  const posts = await kv.get("blog_posts") ?? [];
  const newPost = {
    id: `bp${Date.now()}`,
    title: String(body.title).trim(),
    date: body.date && String(body.date).trim() ? String(body.date).trim() : new Date().toISOString().slice(0, 10),
    blocks: sanitizeBlogBlocks(body.blocks),
    thumbnailUrl: body.thumbnailUrl ?? "",
    tags: Array.isArray(body.tags) ? body.tags.filter((t: any) => BLOG_TAGS.includes(t)) : [],
    authorId: caller.id,
    authorAsFmci: body.authorAsFmci === true,
    createdAt: new Date().toISOString(),
    reactions: { amen: [], pray: [], heart: [] },
    comments: [],
  };
  await kv.set("blog_posts", [newPost, ...posts]);
  return c.json(serializeBlogPost(newPost, caller.id, await listAuthUsers()), 201);
});

app.patch(`${BASE}/blog-posts/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const posts = await kv.get("blog_posts") ?? [];
  const post = posts.find((p: any) => p.id === id);
  if (!post) return c.json({ error: "Post not found" }, 404);
  const isCreator = post.authorId === caller.id;
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (!isCreator && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  if (body.title !== undefined && !String(body.title).trim()) return c.json({ error: "Title is required" }, 400);
  const patch: Record<string, unknown> = {};
  if (body.title !== undefined) patch.title = String(body.title).trim();
  if (body.date !== undefined) patch.date = String(body.date).trim();
  if (body.blocks !== undefined) patch.blocks = sanitizeBlogBlocks(body.blocks);
  if (body.thumbnailUrl !== undefined) patch.thumbnailUrl = body.thumbnailUrl;
  if (body.tags !== undefined) patch.tags = Array.isArray(body.tags) ? body.tags.filter((t: any) => BLOG_TAGS.includes(t)) : [];
  const updated = { ...post, ...patch, updatedAt: new Date().toISOString() };
  await kv.set("blog_posts", posts.map((p: any) => p.id === id ? updated : p));
  return c.json(serializeBlogPost(updated, caller.id, await listAuthUsers()));
});

app.delete(`${BASE}/blog-posts/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const posts = await kv.get("blog_posts") ?? [];
  const post = posts.find((p: any) => p.id === id);
  if (!post) return c.json({ error: "Post not found" }, 404);
  const isCreator = post.authorId === caller.id;
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (!isCreator && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  await kv.set("blog_posts", posts.filter((p: any) => p.id !== id));
  return c.json({ ok: true });
});

// Toggleable, one-active-reaction-per-user (clicking your current reaction
// removes it; clicking a different one switches) — unlike POST /posts/:id/react,
// which is an unauthenticated increment-only counter with no per-user state.
app.post(`${BASE}/blog-posts/:id/react`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const body = await c.req.json();
  if (!BLOG_REACTION_TYPES.includes(body.type)) return c.json({ error: "Invalid reaction type" }, 400);
  const posts = await kv.get("blog_posts") ?? [];
  const post = posts.find((p: any) => p.id === id);
  if (!post) return c.json({ error: "Post not found" }, 404);
  const reactions = post.reactions && typeof post.reactions === "object" ? post.reactions : {};
  const wasActive = (Array.isArray(reactions[body.type]) ? reactions[body.type] : []).includes(caller.id);
  const next: Record<string, string[]> = {};
  for (const t of BLOG_REACTION_TYPES) {
    next[t] = (Array.isArray(reactions[t]) ? reactions[t] : []).filter((u: string) => u !== caller.id);
  }
  if (!wasActive) next[body.type].push(caller.id);
  const updated = { ...post, reactions: next };
  await kv.set("blog_posts", posts.map((p: any) => p.id === id ? updated : p));
  return c.json(serializeBlogPost(updated, caller.id, await listAuthUsers()));
});

app.post(`${BASE}/blog-posts/:id/comments`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const body = await c.req.json();
  const text = String(body.text ?? "").trim();
  if (!text) return c.json({ error: "Comment text is required" }, 400);
  const posts = await kv.get("blog_posts") ?? [];
  const post = posts.find((p: any) => p.id === id);
  if (!post) return c.json({ error: "Post not found" }, 404);
  const comments = Array.isArray(post.comments) ? post.comments : [];
  const newComment = { id: `bc${Date.now()}`, authorId: caller.id, text, createdAt: new Date().toISOString() };
  const updated = { ...post, comments: [...comments, newComment] };
  await kv.set("blog_posts", posts.map((p: any) => p.id === id ? updated : p));
  return c.json(serializeBlogPost(updated, caller.id, await listAuthUsers()), 201);
});

app.delete(`${BASE}/blog-posts/:id/comments/:commentId`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id, commentId } = c.req.param();
  const posts = await kv.get("blog_posts") ?? [];
  const post = posts.find((p: any) => p.id === id);
  if (!post) return c.json({ error: "Post not found" }, 404);
  const comments = Array.isArray(post.comments) ? post.comments : [];
  const comment = comments.find((cm: any) => cm.id === commentId);
  if (!comment) return c.json({ error: "Comment not found" }, 404);
  const isAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (comment.authorId !== caller.id && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  const updated = { ...post, comments: comments.filter((cm: any) => cm.id !== commentId) };
  await kv.set("blog_posts", posts.map((p: any) => p.id === id ? updated : p));
  return c.json(serializeBlogPost(updated, caller.id, await listAuthUsers()));
});

function dmConversationId(userA: string, userB: string) {
  return `dm_${[userA, userB].sort().join("_")}`;
}

async function userSummary(userId: string) {
  const users = await listAuthUsers();
  const u = users.find((x: any) => x.id === userId);
  if (!u) return { id: userId, name: "", avatarUrl: "" };
  return {
    id: u.id,
    name: u.user_metadata?.full_name ?? u.user_metadata?.name ?? "",
    avatarUrl: u.user_metadata?.avatar_url ?? u.user_metadata?.avatarUrl ?? "",
  };
}

app.get(`${BASE}/conversations`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const conversations = await kv.get("conversations") ?? [];
  const blocked = new Set(await getBlockedIds(caller.id));
  // ?archived=1 lists the caller's archived conversations; the default is the
  // inbox. Deleted conversations are hidden from both until a new message
  // arrives (POST /conversations/:id/messages clears deletedBy for everyone).
  const archived = c.req.query("archived") === "1";
  const mine = conversations.filter((conv: any) => Array.isArray(conv.participantIds) &&
    conv.participantIds.includes(caller.id) &&
    !conv.participantIds.some((id: string) => blocked.has(id)) &&
    !conv.deletedBy?.[caller.id] &&
    (archived ? !!conv.archivedBy?.[caller.id] : !conv.archivedBy?.[caller.id]));
  const summaries = await Promise.all(mine.map(async (conv: any) => {
    const otherId = conv.participantIds.find((id: string) => id !== caller.id);
    const other = await userSummary(otherId);
    const messages = Array.isArray(conv.messages) ? conv.messages : [];
    const lastMessage = messages[messages.length - 1] ?? null;
    const lastReadAt = conv.lastReadAt?.[caller.id] ?? null;
    const unreadCount = messages.filter((m: any) => m.senderId !== caller.id && (!lastReadAt || m.createdAt > lastReadAt)).length;
    return {
      id: conv.id,
      otherUser: other,
      lastMessage: lastMessage ? { text: lastMessage.text, senderId: lastMessage.senderId, createdAt: lastMessage.createdAt } : null,
      unreadCount,
      updatedAt: conv.updatedAt,
    };
  }));
  summaries.sort((a: any, b: any) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  return c.json(summaries);
});

async function membersBlocked(a: string, b: string): Promise<boolean> {
  const [aBlocks, bBlocks] = await Promise.all([getBlockedIds(a), getBlockedIds(b)]);
  return aBlocks.includes(b) || bBlocks.includes(a);
}

app.post(`${BASE}/conversations`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { otherUserId } = await c.req.json();
  if (!otherUserId || otherUserId === caller.id) return c.json({ error: "A valid other user is required" }, 400);
  if (await membersBlocked(caller.id, otherUserId)) return c.json({ error: "This conversation is unavailable" }, 403);
  const recipient = await kvClient().auth.admin.getUserById(otherUserId);
  if (recipient.error || !recipient.data.user) return c.json({ error: "Member not found" }, 404);
  const conversations = await kv.get("conversations") ?? [];
  const id = dmConversationId(caller.id, otherUserId);
  let conv = conversations.find((x: any) => x.id === id);
  if (!conv) {
    conv = { id, participantIds: [caller.id, otherUserId], messages: [], lastReadAt: {}, updatedAt: new Date().toISOString() };
    await kv.set("conversations", [conv, ...conversations]);
  }
  const other = await userSummary(otherUserId);
  return c.json({ id: conv.id, otherUser: other, lastMessage: null, unreadCount: 0, updatedAt: conv.updatedAt });
});

app.get(`${BASE}/conversations/:id/messages`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const conversations = await kv.get("conversations") ?? [];
  const conv = conversations.find((x: any) => x.id === id);
  if (!conv || !conv.participantIds.includes(caller.id)) return c.json({ error: "Conversation not found" }, 404);
  const updated = { ...conv, lastReadAt: { ...(conv.lastReadAt ?? {}), [caller.id]: new Date().toISOString() } };
  await kv.set("conversations", conversations.map((x: any) => x.id === id ? updated : x));
  const messages = Array.isArray(conv.messages) ? conv.messages : [];
  const hydrated = await Promise.all(messages.map(async (message: any) => {
    if (!message.imagePath) return message;
    const { data, error } = await kvClient().storage.from("messages").createSignedUrl(message.imagePath, 3600);
    if (error) throw error;
    return { ...message, imageUrl: data.signedUrl };
  }));
  return c.json(hydrated);
});

app.put(`${BASE}/conversations/:id/images/:imageId`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id, imageId } = c.req.param();
  if (!/^[0-9a-f-]{36}$/i.test(imageId)) return c.json({ error: "Invalid image upload" }, 400);
  const conversations = await kv.get("conversations") ?? [];
  const conv = conversations.find((x: any) => x.id === id);
  if (!conv || !conv.participantIds.includes(caller.id)) return c.json({ error: "Conversation not found" }, 404);
  for (const participant of conv.participantIds) {
    if (participant !== caller.id && await membersBlocked(caller.id, participant)) return c.json({ error: "This conversation is unavailable" }, 403);
  }
  const reader = c.req.raw.body?.getReader();
  if (!reader) return c.json({ error: "Choose an image" }, 400);
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { value, done } = await reader.read(); if (done) break;
    size += value.length;
    if (size > 500_000) { await reader.cancel(); return c.json({ error: "Image must be 500 KB or smaller" }, 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return c.json({ error: "Choose a JPEG image" }, 415);
  const imagePath = `${caller.id}/${id}/${imageId}.jpg`;
  const { error } = await kvClient().storage.from("messages").upload(imagePath, bytes, { contentType: "image/jpeg", cacheControl: "3600", upsert: false });
  if (error) return c.json({ error: "Unable to upload image. Please try again." }, 500);
  return c.json({ imagePath }, 201);
});

app.post(`${BASE}/conversations/:id/messages`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const { text, imagePath } = await c.req.json();
  if ((!text || !String(text).trim()) && !imagePath) return c.json({ error: "Write a message or attach an image" }, 400);
  const conversations = await kv.get("conversations") ?? [];
  const conv = conversations.find((x: any) => x.id === id);
  if (!conv || !conv.participantIds.includes(caller.id)) return c.json({ error: "Conversation not found" }, 404);
  for (const participant of conv.participantIds) {
    if (participant !== caller.id && await membersBlocked(caller.id, participant)) return c.json({ error: "This conversation is unavailable" }, 403);
  }
  if (imagePath && !new RegExp(`^${caller.id}/${id}/[0-9a-f-]{36}\\.jpg$`, "i").test(String(imagePath))) return c.json({ error: "Invalid image attachment" }, 400);
  const message = { id: `m${Date.now()}`, senderId: caller.id, text: String(text ?? "").trim(), ...(imagePath ? { imagePath } : {}), createdAt: new Date().toISOString() };
  const messages = [...(Array.isArray(conv.messages) ? conv.messages : []), message];
  // A new message resurfaces the conversation for anyone who deleted it —
  // the other person reaching out again is exactly when it should come back.
  const deletedBy = { ...(conv.deletedBy ?? {}) };
  for (const uid of conv.participantIds) delete deletedBy[uid];
  const updated = { ...conv, messages, updatedAt: message.createdAt, lastReadAt: { ...(conv.lastReadAt ?? {}), [caller.id]: message.createdAt }, deletedBy };
  await kv.set("conversations", conversations.map((x: any) => x.id === id ? updated : x));
  // Fire-and-forget — a slow/failed push must never delay or fail the
  // message send itself. Only the OTHER participant(s) get notified.
  const senderName = caller.user_metadata?.full_name ?? caller.user_metadata?.name ?? "New message";
  for (const uid of conv.participantIds.filter((u: string) => u !== caller.id)) {
    sendPushToUser(uid, {
      title: senderName,
      body: message.text ? (message.text.length > 120 ? message.text.slice(0, 117) + "…" : message.text) : "Shared an image",
      url: `/?messageFrom=${encodeURIComponent(caller.id)}&message=${encodeURIComponent(message.id)}`,
      tag: `dm-${id}`,
    }).catch(() => {});
  }
  return c.json(message, 201);
});

// --- Conversation management: archive, unarchive, delete --------------------
// All three are per-user and silent — the other participant's copy is never
// touched, and they are never told. Delete is a soft delete: the conversation
// stays in storage and resurfaces for the caller the moment either side sends
// a new message (the sender clears deletedBy for everyone).

app.post(`${BASE}/conversations/:id/archive`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const conversations = await kv.get("conversations") ?? [];
  const conv = conversations.find((x: any) => x.id === id);
  if (!conv || !conv.participantIds.includes(caller.id)) return c.json({ error: "Conversation not found" }, 404);
  const updated = { ...conv, archivedBy: { ...(conv.archivedBy ?? {}), [caller.id]: true } };
  await kv.set("conversations", conversations.map((x: any) => x.id === id ? updated : x));
  return c.json({ ok: true });
});

app.post(`${BASE}/conversations/:id/unarchive`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const conversations = await kv.get("conversations") ?? [];
  const conv = conversations.find((x: any) => x.id === id);
  if (!conv || !conv.participantIds.includes(caller.id)) return c.json({ error: "Conversation not found" }, 404);
  const archivedBy = { ...(conv.archivedBy ?? {}) };
  delete archivedBy[caller.id];
  const updated = { ...conv, archivedBy };
  await kv.set("conversations", conversations.map((x: any) => x.id === id ? updated : x));
  return c.json({ ok: true });
});

app.delete(`${BASE}/conversations/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const conversations = await kv.get("conversations") ?? [];
  const conv = conversations.find((x: any) => x.id === id);
  if (!conv || !conv.participantIds.includes(caller.id)) return c.json({ error: "Conversation not found" }, 404);
  const deletedBy = { ...(conv.deletedBy ?? {}), [caller.id]: true };
  const archivedBy = { ...(conv.archivedBy ?? {}) };
  delete archivedBy[caller.id];
  const updated = { ...conv, deletedBy, archivedBy };
  await kv.set("conversations", conversations.map((x: any) => x.id === id ? updated : x));
  return c.json({ ok: true });
});

// --- Reports ---------------------------------------------------------------

// Resolves the content a report points at. Null when the post or comment has
// since been deleted — the queue says so rather than showing a blank row.
function reportTargetPreview(report: any, posts: any[]): any {
  // Same content/body fallback the client's adaptPost() uses — the seed posts
  // carry `body` where everything created since carries `content`.
  const postText = (p: any) => (typeof p.content === "string" ? p.content : (typeof p.body === "string" ? p.body : ""));
  if (report.targetType === "post") {
    const post = posts.find((p: any) => p.id === report.targetId);
    if (!post) return null;
    return { kind: "post", text: postText(post), image: post.image ?? null, type: post.type ?? "post", createdAt: post.createdAt ?? null };
  }
  if (report.targetType === "comment") {
    for (const post of posts) {
      const comment = (Array.isArray(post.comments) ? post.comments : []).find((cm: any) => cm.id === report.targetId);
      if (comment) return { kind: "comment", text: comment.text ?? "", createdAt: comment.createdAt ?? null, postId: post.id, postText: postText(post) };
    }
    return null;
  }
  // Reported users and direct messages carry no previewable content here: a DM
  // lives in a private conversation, and a profile is already linked by name.
  return null;
}

app.post(`${BASE}/reports`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const body = await c.req.json();
  if (!["story", "post", "comment", "user", "message", "other"].includes(body?.targetType)) {
    return c.json({ error: "A valid targetType is required" }, 400);
  }
  if (!body?.targetId) return c.json({ error: "targetId is required" }, 400);
  if (body.targetType === "other" && (typeof body.note !== "string" || body.note.trim().length < 20)) return c.json({ error: "Describe the content and concern in at least 20 characters" }, 400);
  if (String(body.note ?? "").length > 4000 || String(body.targetId).length > 1000) return c.json({ error: "Report is too long" }, 400);
  if (!REPORT_REASONS.includes(body?.reason)) return c.json({ error: "A valid reason is required" }, 400);

  if (body.targetType === "story") {
    const { data: story } = await kvClient().from('photo_stories').select('author_id,state,expires_at').eq('id',body.targetId).maybeSingle();
    if (!story || story.state !== 'published' || Date.parse(story.expires_at) <= Date.now()) return c.json({error:'Story has expired or is unavailable'},404);
    const blocks = await kv.get('user_blocks') ?? {};
    if ((blocks[caller.id] ?? []).includes(story.author_id) || (blocks[story.author_id] ?? []).includes(caller.id)) return c.json({error:'Story unavailable'},404);
    body.targetAuthorId = story.author_id;
  }
  if (body.targetType === 'message' && String(body.targetId).startsWith('group:')) {
    const match = String(body.targetId).match(/^group:([a-f0-9-]{36}):message:(\d{1,19})$/i);
    if (!match) return c.json({error:'Invalid group message'},400);
    const db=kvClient();
    const {data:member}=await db.from('network_group_members').select('history_after').eq('conversation_id',match[1]).eq('user_id',caller.id).maybeSingle();
    const {data:message}=await db.from('network_group_messages').select('id,sender_id,text').eq('conversation_id',match[1]).eq('id',match[2]).maybeSingle();
    if (!member || !message || BigInt(message.id)<=BigInt(member.history_after) || await membersBlocked(caller.id,message.sender_id)) return c.json({error:'Message unavailable'},404);
    body.targetAuthorId=message.sender_id;
    body.note=`Group message: ${message.text}\n\nConcern: ${String(body.note??'')}`.slice(0,4000);
  }
  const reports = await kv.get("content_reports") ?? [];
  // One open report per person per item, so a repeat tap doesn't flood the queue.
  const already = reports.some((r: any) =>
    r.reporterId === caller.id && r.targetType === body.targetType &&
    r.targetId === String(body.targetId) && r.status === "open");
  if (already) return c.json({ ok: true, duplicate: true });

  const report = {
    // Random suffix as well as the clock: moderators act on a report by id, and
    // two filed in the same millisecond would otherwise be resolved together.
    id: `r${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    targetType: body.targetType,
    targetId: String(body.targetId),
    targetAuthorId: body.targetAuthorId ?? null,
    reason: body.reason,
    note: typeof body.note === "string" ? body.note.slice(0, 4000) : "",
    reporterId: caller.id,
    status: "open",
    createdAt: new Date().toISOString(),
  };
  await kv.set("content_reports", [report, ...reports]);

  // Fire-and-forget, same as the DM and event pushes — a push failure must
  // never fail the report or delay the reporter's confirmation. A report only
  // means something if a human hears about it, so every moderator is told.
  listAuthUsers().then((users: any[]) => {
    for (const u of users) {
      if (u.id === caller.id) continue;
      if (!["admin", "moderator", "superadmin"].includes(callerRole(u))) continue;
      sendPushToUser(u.id, {
        title: "New content report",
        body: `${REASON_LABELS[report.reason] ?? report.reason} — ${report.note || `a ${report.targetType}`}`,
        url: "/admin",
        tag: `report-${report.id}`,
      }).catch(() => {});
    }
  }).catch(() => {});

  return c.json({ ok: true });
});

async function storyReportPreview(id: string) {
  const {data: story} = await kvClient().from('photo_stories').select('*').eq('id',id).maybeSingle();
  if (!story || story.state !== 'published' || Date.parse(story.expires_at) <= Date.now()) return null;
  const {data} = await kvClient().storage.from('stories').createSignedUrl(story.object_path,Math.max(1,Math.min(60,Math.floor((Date.parse(story.expires_at)-Date.now())/1000))));
  return {kind:'story',text:story.caption,image:data?.signedUrl ?? null,createdAt:story.published_at};
}

// Review queue. Apple expects reports to be acted on, not merely collected.
app.get(`${BASE}/reports`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  if (!["admin", "moderator", "superadmin"].includes(callerRole(caller))) {
    return c.json({ error: "Not permitted" }, 403);
  }
  const reports = await kv.get("content_reports") ?? [];
  // The reported content itself, not just its id — a moderator can't judge a
  // report without seeing what was written.
  const posts = await kv.get("posts") ?? SEED_POSTS;
  const withNames = await Promise.all(reports.map(async (r: any) => ({
    ...r,
    reporter: await userSummary(r.reporterId),
    targetAuthor: r.targetAuthorId ? await userSummary(r.targetAuthorId) : null,
    targetPreview: r.targetType === "story" ? await storyReportPreview(r.targetId) : reportTargetPreview(r, posts),
  })));
  return c.json(withNames);
});

app.put(`${BASE}/reports/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  if (!["admin", "moderator", "superadmin"].includes(callerRole(caller))) {
    return c.json({ error: "Not permitted" }, 403);
  }
  const { status } = await c.req.json();
  if (!["open", "actioned", "dismissed"].includes(status)) return c.json({ error: "A valid status is required" }, 400);
  const reports = await kv.get("content_reports") ?? [];
  const next = reports.map((r: any) => (r.id === c.req.param("id")
    ? { ...r, status, reviewedBy: caller.id, reviewedAt: new Date().toISOString() }
    : r));
  await kv.set("content_reports", next);
  return c.json({ ok: true });
});

// --- Blocks ----------------------------------------------------------------

app.get(`${BASE}/blocks`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const ids = await getBlockedIds(caller.id);
  return c.json(await Promise.all(ids.map((id) => userSummary(id))));
});

app.post(`${BASE}/blocks`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { userId } = await c.req.json();
  if (!userId) return c.json({ error: "userId is required" }, 400);
  if (userId === caller.id) return c.json({ error: "You cannot block yourself" }, 400);
  const ids = await getBlockedIds(caller.id);
  if (!ids.includes(userId)) await saveBlockedIds(caller.id, [...ids, userId]);
  return c.json({ ok: true });
});

app.delete(`${BASE}/blocks/:userId`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const userId = c.req.param("userId");
  const ids = await getBlockedIds(caller.id);
  await saveBlockedIds(caller.id, ids.filter((id) => id !== userId));
  return c.json({ ok: true });
});

app.post(`${BASE}/push/subscribe`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const subscription = await c.req.json();
  if (!subscription?.endpoint) return c.json({ error: "A valid push subscription is required" }, 400);
  const existing = await getUserSubscriptions(caller.id);
  const withoutThis = existing.filter((s: any) => s.endpoint !== subscription.endpoint);
  await saveUserSubscriptions(caller.id, [...withoutThis, subscription]);
  return c.json({ ok: true });
});

app.post(`${BASE}/push/unsubscribe`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { endpoint } = await c.req.json();
  if (!endpoint) return c.json({ error: "endpoint is required" }, 400);
  const existing = await getUserSubscriptions(caller.id);
  await saveUserSubscriptions(caller.id, existing.filter((s: any) => s.endpoint !== endpoint));
  return c.json({ ok: true });
});

// Native-app counterpart to /push/subscribe — registers an APNs device token
// (obtained via @capacitor/push-notifications) instead of a Web Push
// subscription object.
app.post(`${BASE}/push/register-device`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { token, platform } = await c.req.json();
  if (!token) return c.json({ error: "A device token is required" }, 400);
  const existing = await getUserNativeTokens(caller.id);
  const withoutThis = existing.filter((t: any) => t.token !== token);
  await saveUserNativeTokens(caller.id, [...withoutThis, { token, platform: platform ?? "ios", createdAt: new Date().toISOString() }]);
  return c.json({ ok: true });
});

app.post(`${BASE}/push/unregister-device`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { token } = await c.req.json();
  if (!token) return c.json({ error: "token is required" }, 400);
  const existing = await getUserNativeTokens(caller.id);
  await saveUserNativeTokens(caller.id, existing.filter((t: any) => t.token !== token));
  return c.json({ ok: true });
});

// Self-service account deletion — Apple App Store Guideline 5.1.1(v) requires
// any app offering account creation to also offer real in-app deletion (not
// deactivation, not "email support").
//
// Deleting the auth row alone left every post, comment, review, RSVP and
// membership standing, merely re-attributed to "Unknown" — the content was
// still there for everyone to read. A member deleting their account means
// their contributions go with it, so purgeUserContent() walks every store
// that holds any of it.
//
// What survives is deliberately narrow: posts and events by *other* people
// that they had merely commented on or joined stay, minus their own part in
// them, and analytics keeps its aggregate shape with the user id stripped.
async function purgeUserUploads(userId: string): Promise<void> {
  const client = kvClient();
  const { data, error } = await client.rpc("account_uploads", { p_user: userId });
  if (error) throw new Error("Unable to list account uploads. Please retry deletion.");
  const buckets = new Map<string, string[]>();
  for (const item of data ?? []) {
    const paths = buckets.get(item.bucket_id) ?? [];
    paths.push(item.name); buckets.set(item.bucket_id, paths);
  }
  for (const [bucket, paths] of buckets) {
    for (let start = 0; start < paths.length; start += 100) {
      const { error } = await client.storage.from(bucket).remove(paths.slice(start, start + 100));
      if (error) throw new Error("Unable to remove account uploads. Please retry deletion.");
    }
  }
  const remaining = await client.rpc("account_uploads", { p_user: userId });
  if (remaining.error || remaining.data?.length) throw new Error("Upload cleanup is not complete. Please retry deletion.");
}

async function purgeUserContent(userId: string): Promise<void> {
  await purgeUserUploads(userId);
  // Posts they wrote, and their comments on posts that remain.
  const posts = await kv.get("posts") ?? SEED_POSTS;
  await kv.set("posts", posts
    .filter((p: any) => p.authorId !== userId)
    .map((p: any) => (Array.isArray(p.comments) && p.comments.some((cm: any) => cm.authorId === userId)
      ? { ...p, comments: p.comments.filter((cm: any) => cm.authorId !== userId) }
      : p)));

  // Events they created, their comments on the rest, and their RSVPs.
  const events = await kv.get("events") ?? [];
  await kv.set("events", events
    .filter((e: any) => e.createdBy !== userId)
    .map((e: any) => ({
      ...e,
      comments: (Array.isArray(e.comments) ? e.comments : []).filter((cm: any) => cm.authorId !== userId),
      going: (Array.isArray(e.going) ? e.going : []).filter((u: string) => u !== userId),
      interested: (Array.isArray(e.interested) ? e.interested : []).filter((u: string) => u !== userId),
    })));

  const series = await kv.get("meeting_series") ?? [];
  await kv.set("meeting_series", series.filter((m: any) => m.createdBy !== userId));

  // Resources they submitted, and their reviews of everyone else's — the
  // star rating is recomputed so it doesn't keep counting a deleted review.
  const resources = await kv.get("resources") ?? [];
  await kv.set("resources", resources
    .filter((r: any) => r.createdBy !== userId)
    .map((r: any) => {
      const list = Array.isArray(r.reviewList) ? r.reviewList : [];
      return list.some((rv: any) => rv.userId === userId)
        ? recomputeResourceRating({ ...r, reviewList: list.filter((rv: any) => rv.userId !== userId) })
        : r;
    }));

  // Blog posts they wrote, plus their comments and reactions on the rest.
  const blogPosts = await kv.get("blog_posts") ?? [];
  await kv.set("blog_posts", blogPosts
    .filter((b: any) => b.authorId !== userId)
    .map((b: any) => {
      const reactions = b.reactions && typeof b.reactions === "object" ? b.reactions : {};
      const nextReactions: Record<string, string[]> = {};
      for (const key of ["amen", "pray", "heart"]) {
        nextReactions[key] = (Array.isArray(reactions[key]) ? reactions[key] : []).filter((u: string) => u !== userId);
      }
      return {
        ...b,
        reactions: nextReactions,
        comments: (Array.isArray(b.comments) ? b.comments : []).filter((cm: any) => cm.authorId !== userId),
      };
    }));

  // Group memberships. A group left with nobody in it was theirs alone and
  // goes with them, rather than lingering empty in the groups list.
  const groups = await kv.get("groups") ?? [];
  await kv.set("groups", groups
    .map((g: any) => ({
      ...g,
      memberIds: (Array.isArray(g.memberIds) ? g.memberIds : []).filter((u: string) => u !== userId),
      admins: (Array.isArray(g.admins) ? g.admins : []).filter((u: string) => u !== userId),
    }))
    .filter((g: any) => {
      const wasMember = (groups.find((x: any) => x.id === g.id)?.memberIds ?? []).includes(userId);
      return !(wasMember && g.memberIds.length === 0);
    }));

  // Ministry memberships and pending join requests, on the same rule: an org
  // left with nobody at all goes too; one with members standing stays, for the
  // remaining members and the admin panel to sort out.
  const orgs = await kv.get("orgs") ?? SEED_ORGS;
  await kv.set("orgs", orgs
    .map((o: any) => ({
      ...o,
      members: (Array.isArray(o.members) ? o.members : []).filter((m: any) => m.userId !== userId),
      joinRequests: (Array.isArray(o.joinRequests) ? o.joinRequests : []).filter((r: any) => r.userId !== userId),
    }))
    .filter((o: any) => {
      const wasMember = (orgs.find((x: any) => x.id === o.id)?.members ?? []).some((m: any) => m.userId === userId);
      return !(wasMember && o.members.length === 0);
    }));

  // Direct messages. These are one-to-one, so a conversation with a deleted
  // member has nothing left to be — it goes in full rather than leaving the
  // other person a half-thread they can never reply to.
  const conversations = await kv.get("conversations") ?? [];
  await kv.set("conversations", conversations.filter((cv: any) =>
    !(Array.isArray(cv.participantIds) ? cv.participantIds : []).includes(userId)));

  // Reports they filed, and reports about them — the content those pointed at
  // has just been deleted, so nothing is left for a moderator to act on.
  const reports = await kv.get("content_reports") ?? [];
  await kv.set("content_reports", reports.filter((r: any) =>
    r.reporterId !== userId && r.targetAuthorId !== userId));

  const verifications = await kv.get("verification_requests") ?? [];
  await kv.set("verification_requests", verifications.filter((v: any) => v.userId !== userId));

  // Their block list, and their id anywhere in someone else's.
  const blocksAll = await kv.get("user_blocks") ?? {};
  const nextBlocks: Record<string, string[]> = {};
  for (const [blockerId, ids] of Object.entries(blocksAll)) {
    if (blockerId === userId) continue;
    nextBlocks[blockerId] = (Array.isArray(ids) ? ids : []).filter((id: string) => id !== userId);
  }
  await kv.set("user_blocks", nextBlocks);

  // Analytics keeps its aggregate shape but stops naming them.
  const sessions = await kv.get("analytics_sessions") ?? [];
  if (sessions.some((sn: any) => sn.userId === userId)) {
    await kv.set("analytics_sessions", sessions.map((sn: any) => (sn.userId === userId ? { ...sn, userId: null } : sn)));
  }

  const subsAll = await kv.get("push_subscriptions") ?? {};
  if (subsAll[userId]) { delete subsAll[userId]; await kv.set("push_subscriptions", subsAll); }
  const tokensAll = await kv.get("native_push_tokens") ?? {};
  if (tokensAll[userId]) { delete tokensAll[userId]; await kv.set("native_push_tokens", tokensAll); }
}

app.patch(`${BASE}/me/profile`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const body = await c.req.json().catch(() => ({}));
  const allowed = [
    "full_name", "avatar_url", "bio", "title", "church", "location", "city", "state", "country",
    "website", "phone", "requestedMinistryRoles", "analytics_opt_out", "additionalRoles",
    "communicationPrefs", "memberSince", "primaryMinistryId", "welcomeChecklist",
    "welcomeDirectoryVisited", "welcomeGuideDismissed", "welcomeGuideEligible",
  ];
  const meta = { ...(caller.user_metadata ?? {}) };
  for (const key of allowed) if (body[key] !== undefined) meta[key] = body[key];
  const res = await updateUserMeta(caller.id, meta);
  if (!res.ok) return c.json({ error: "Failed to update profile" }, 500);
  return c.json({ user_metadata: meta });
});

app.delete(`${BASE}/me`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);

  // Content first: if the auth row went first the caller could no longer be
  // authenticated to finish, and their posts would be stranded for good.
  await purgeUserContent(caller.id);

  const res = await fetch(`${SUPABASE_URL()}/auth/v1/admin/users/${caller.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${SERVICE_KEY()}`, apikey: SERVICE_KEY() },
  });
  if (!res.ok) return c.json({ error: "Failed to delete account" }, 500);
  return c.json({ ok: true });
});

function serializeGroup(g: any, callerId: string) {
  const memberIds = Array.isArray(g.memberIds) ? g.memberIds : [];
  return { ...g, members: memberIds.length, joined: memberIds.includes(callerId) };
}

app.get(`${BASE}/groups`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const groups = await kv.get("groups") ?? [];
  return c.json(groups.map((g: any) => serializeGroup(g, caller.id)));
});

app.post(`${BASE}/groups`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const body = await c.req.json();
  if (!body.name || !String(body.name).trim()) return c.json({ error: "Group name is required" }, 400);
  const groups = await kv.get("groups") ?? [];
  const newGroup = {
    id: `g${Date.now()}`,
    name: String(body.name).trim(),
    description: body.description ?? "",
    about: body.about ?? body.description ?? "",
    type: ["Leadership-Only", "Private", "Public", "Invite-Only"].includes(body.type) ? body.type : "Public",
    img: body.img ?? "",
    founded: new Date().toISOString(),
    lastActivity: "just now",
    // Creator joins and becomes admin automatically.
    memberIds: [caller.id],
    admins: [caller.id],
  };
  await kv.set("groups", [newGroup, ...groups]);
  return c.json(serializeGroup(newGroup, caller.id), 201);
});

app.patch(`${BASE}/groups/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const groups = await kv.get("groups") ?? [];
  const group = groups.find((g: any) => g.id === id);
  if (!group) return c.json({ error: "Group not found" }, 404);
  const isGroupAdmin = Array.isArray(group.admins) && group.admins.includes(caller.id);
  const isPlatformAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (!isGroupAdmin && !isPlatformAdmin) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  if (body.name !== undefined && !String(body.name).trim()) return c.json({ error: "Group name is required" }, 400);
  const EDITABLE_FIELDS = ["name", "description", "about", "type", "img"];
  const patch: Record<string, unknown> = {};
  for (const f of EDITABLE_FIELDS) {
    if (body[f] !== undefined) patch[f] = f === "name" ? String(body[f]).trim() : body[f];
  }
  if (patch.type && !["Leadership-Only", "Private", "Public", "Invite-Only"].includes(patch.type as string)) delete patch.type;
  const updated = { ...group, ...patch };
  await kv.set("groups", groups.map((g: any) => g.id === id ? updated : g));
  return c.json(serializeGroup(updated, caller.id));
});

app.delete(`${BASE}/groups/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const groups = await kv.get("groups") ?? [];
  const group = groups.find((g: any) => g.id === id);
  if (!group) return c.json({ error: "Group not found" }, 404);
  const isGroupAdmin = Array.isArray(group.admins) && group.admins.includes(caller.id);
  const isPlatformAdmin = ["superadmin", "admin"].includes(callerRole(caller));
  if (!isGroupAdmin && !isPlatformAdmin) return c.json({ error: "Forbidden" }, 403);
  await kv.set("groups", groups.filter((g: any) => g.id !== id));
  return c.json({ ok: true });
});

app.post(`${BASE}/groups/:id/join`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const groups = await kv.get("groups") ?? [];
  const group = groups.find((g: any) => g.id === id);
  if (!group) return c.json({ error: "Group not found" }, 404);
  const memberIds = Array.isArray(group.memberIds) ? group.memberIds : [];
  const updated = { ...group, memberIds: memberIds.includes(caller.id) ? memberIds : [...memberIds, caller.id] };
  await kv.set("groups", groups.map((g: any) => g.id === id ? updated : g));
  return c.json(serializeGroup(updated, caller.id));
});

app.post(`${BASE}/groups/:id/leave`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const groups = await kv.get("groups") ?? [];
  const group = groups.find((g: any) => g.id === id);
  if (!group) return c.json({ error: "Group not found" }, 404);
  const memberIds = (Array.isArray(group.memberIds) ? group.memberIds : []).filter((uid: string) => uid !== caller.id);
  const updated = { ...group, memberIds };
  await kv.set("groups", groups.map((g: any) => g.id === id ? updated : g));
  return c.json(serializeGroup(updated, caller.id));
});

// Any signed-in member can see a group's roster, not just its own members —
// membership itself, and Leadership-Only/Private/Invite-Only access, still
// gate joining and posting, but the member list is public within the network.
app.get(`${BASE}/groups/:id/members`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const { id } = c.req.param();
  const groups = await kv.get("groups") ?? [];
  const group = groups.find((g: any) => g.id === id);
  if (!group) return c.json({ error: "Group not found" }, 404);
  const memberIds = new Set(Array.isArray(group.memberIds) ? group.memberIds : []);
  const admins = new Set(Array.isArray(group.admins) ? group.admins : []);
  const users = await listAuthUsers();
  const members = users
    .filter((u: any) => memberIds.has(u.id))
    .map((u: any) => ({
      id: u.id,
      name: u.user_metadata?.full_name ?? u.user_metadata?.name ?? "",
      title: u.user_metadata?.title ?? "",
      church: u.user_metadata?.church ?? "",
      avatarUrl: u.user_metadata?.avatar_url ?? u.user_metadata?.avatarUrl ?? "",
      isAdmin: admins.has(u.id),
    }))
    .sort((a: any, b: any) => Number(b.isAdmin) - Number(a.isAdmin));
  return c.json(members);
});

app.put(`${BASE}/orgs`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!["admin", "superadmin"].includes(callerRole(caller))) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  if (!Array.isArray(body)) return c.json({ error: "Organization list required" }, 400);
  const previous = await kv.get("orgs") ?? SEED_ORGS;
  // This admin route round-trips whatever shape the client fetched from
  // GET /orgs (a serialized, enriched response) straight back into storage —
  // so any purely-computed/derived field GET /orgs ever returns must be
  // stripped here, or it gets permanently baked into the stored record.
  // (This is exactly how retired following/followerCount fields ended up
  // stuck in storage after follower functionality was removed.)
  const updated = body.map((o: any) => {
    const prev = previous.find((p: any) => p.id === o.id);
    const { following, followerCount, followerIds, hasPendingRequest, pendingRequestCount, ...clean } = o;
    // Membership changes belong exclusively to the dedicated routes.
    clean.members = prev?.members ?? [];
    // If an admin edit changed an org's location/address, its cached geocode
    // is stale — clear it so /orgs/locations re-geocodes on the next request.
    if (prev && (prev.location !== clean.location || prev.address !== clean.address)) {
      const { lat, lng, geocodeFailed, geocodeRetryAfter, ...rest } = clean;
      return rest;
    }
    return clean;
  });
  await kv.set("orgs", updated);
  return c.json(updated);
});

app.get(`${BASE}/admin/users`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!["superadmin", "admin"].includes(callerRole(caller))) return c.json({ error: "Forbidden" }, 403);
  const users = await listAuthUsers();
  return c.json(users.map((u: any) => ({
    id: u.id,
    email: u.email,
    name: u.user_metadata?.full_name ?? u.user_metadata?.name ?? "",
    role: u.app_metadata?.role ?? "member",
    church: u.user_metadata?.church ?? "",
    location: u.user_metadata?.location ?? "",
    title: u.user_metadata?.title ?? "",
    avatarUrl: u.user_metadata?.avatar_url ?? u.user_metadata?.avatarUrl ?? "",
    status: memberStatus(u),
    verified: !!u.user_metadata?.verified,
    fmciLeadershipRole: u.user_metadata?.fmciLeadershipRole ?? "",
    createdAt: u.created_at,
    lastSignIn: u.last_sign_in_at,
    confirmed: !!u.confirmed_at,
  })));
});

app.get(`${BASE}/admin/dashboard/summary`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!["superadmin", "admin"].includes(callerRole(caller))) {
    return c.json({ error: "Forbidden" }, 403);
  }
  try {
    const [posts, reports, users] = await Promise.all([
      kv.get("posts"),
      kv.get("content_reports"),
      listAuthUsers(),
    ]);
    return c.json(calculateDashboardMetrics(posts ?? SEED_POSTS, reports ?? [], users, Date.now()));
  } catch {
    return c.json({ error: "Unable to load dashboard metrics" }, 503);
  }
});

const FMCI_LEADERSHIP_ROLES = ["Apostolic Leadership Team", "Apostolic Council", "Apostolic Team Leader"];

app.post(`${BASE}/admin/update-member`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller || !["superadmin", "admin"].includes(caller.app_metadata?.role)) return c.json({ error: "Forbidden" }, 403);
  const { userId, patch } = await c.req.json();
  if (!userId || !patch) return c.json({ error: "userId and patch required" }, 400);
  // FMCI Leadership Role is superadmin-only — a plain admin's request silently
  // drops the field rather than erroring, same convention as the RPC's
  // unknown-field handling elsewhere in this admin flow.
  if ("fmciLeadershipRole" in patch) {
    if (callerRole(caller) !== "superadmin") {
      delete patch.fmciLeadershipRole;
    } else if (patch.fmciLeadershipRole && !FMCI_LEADERSHIP_ROLES.includes(patch.fmciLeadershipRole)) {
      return c.json({ error: "Invalid FMCI Leadership Role" }, 400);
    }
  }
  const userRes = await fetch(`${SUPABASE_URL()}/auth/v1/admin/users/${userId}`, {
    headers: { Authorization: `Bearer ${SERVICE_KEY()}`, apikey: SERVICE_KEY() },
  });
  if (!userRes.ok) return c.json({ error: "User not found" }, 404);
  const user = await userRes.json();
  const merged = { ...user.user_metadata, ...patch,
    ...(Array.isArray(patch.ministryRoles) ? { requestedMinistryRoles: patch.ministryRoles } : {}),
  };
  const trustedClaims: Record<string, unknown> = {};
  if ("fmciLeadershipRole" in patch) trustedClaims.fmciLeadershipRole = patch.fmciLeadershipRole;
  const res = await updateUserMeta(userId, merged, trustedClaims);
  if (!res.ok) return c.json({ error: await res.text() }, res.status);
  // An admin explicitly assigning a fivefold role also approves that role.
  if (Array.isArray(patch.ministryRoles)) {
    for (const role of patch.ministryRoles) {
      if (!["Pastor", "Teacher", "Evangelist", "Apostle", "Prophet"].includes(role)) continue;
      const { error } = await kvClient().rpc("review_ministry_role", {
        p_admin: caller.id, p_user: userId, p_role: role, p_status: "approved",
      });
      if (error) return c.json({ error: "Profile saved but role approval failed. Please review the request." }, 500);
    }
  }
  return c.json({ ok: true });
});

// Admin-initiated deletion. Goes through the same purgeUserContent() as
// self-service DELETE /me: the confirmation in MembersAdmin promises "all
// their data", and the admin_delete_user RPC it used to call removed only the
// auth row, leaving every post and comment standing under "Unknown".
app.delete(`${BASE}/admin/users/:id`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  if (!["superadmin", "admin"].includes(callerRole(caller))) return c.json({ error: "Forbidden" }, 403);
  const userId = c.req.param("id");
  // Deleting yourself here would strand the panel mid-request; the account
  // settings flow is the way out.
  if (userId === caller.id) return c.json({ error: "Use account settings to delete your own account" }, 400);

  const userRes = await fetch(`${SUPABASE_URL()}/auth/v1/admin/users/${userId}`, {
    headers: { Authorization: `Bearer ${SERVICE_KEY()}`, apikey: SERVICE_KEY() },
  });
  if (!userRes.ok) return c.json({ error: "User not found" }, 404);
  // Only a superadmin may delete another admin — the same asymmetry that keeps
  // role assignment superadmin-only.
  const target = await userRes.json();
  if (["superadmin", "admin"].includes(callerRole(target)) && callerRole(caller) !== "superadmin") {
    return c.json({ error: "Only superadmins can delete an admin" }, 403);
  }

  await purgeUserContent(userId);

  const res = await fetch(`${SUPABASE_URL()}/auth/v1/admin/users/${userId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${SERVICE_KEY()}`, apikey: SERVICE_KEY() },
  });
  if (!res.ok) return c.json({ error: await res.text() }, res.status);
  return c.json({ ok: true });
});

app.post(`${BASE}/admin/set-role`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Only superadmins can assign roles" }, 403);
  const { userId, role } = await c.req.json();
  if (!userId || !role || !["superadmin", "admin", "member"].includes(role)) return c.json({ error: "Invalid request" }, 400);
  const res = await setUserRole(userId, role);
  if (!res.ok) return c.json({ error: await res.text() }, res.status);
  return c.json({ ok: true, userId, role });
});

app.post(`${BASE}/admin/clear-posts`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Forbidden" }, 403);
  await kv.set("posts", []);
  return c.json({ ok: true });
});

app.post(`${BASE}/admin/remove-orphaned-posts`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Forbidden" }, 403);
  const users = await listAuthUsers();
  const validNames = new Set(
    users
      .map((u: any) => (u.user_metadata?.full_name ?? u.user_metadata?.name ?? "").trim().toLowerCase())
      .filter(Boolean)
  );
  const posts = await kv.get("posts") ?? [];
  const kept = posts.filter((p: any) => {
    const authorName = typeof p.author === "string" ? p.author : (p.author?.name ?? "");
    return validNames.has((authorName || "").trim().toLowerCase());
  });
  const removed = posts.length - kept.length;
  await kv.set("posts", kept);
  return c.json({ removed, message: `${removed} orphaned post${removed === 1 ? "" : "s"} removed.` });
});

app.post(`${BASE}/admin/bootstrap`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  const users = await listAuthUsers();
  if (users.some((u: any) => u.app_metadata?.role === "superadmin")) {
    return c.json({ error: "A super administrator already exists. Contact them to request access." }, 409);
  }
  const res = await setUserRole(caller.id, "superadmin");
  if (!res.ok) return c.json({ error: await res.text() }, res.status);
  return c.json({ ok: true, message: "You are now a super administrator. Sign out and sign back in to activate your access." });
});

// Signed-in members can invite someone; only admins may replace an existing code.
async function createInvitation(c: Context, adminOnly: boolean) {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Sign in to invite someone" }, 401);
  if (caller.is_anonymous || caller.user_metadata?.status === "suspended" ||
      (caller.banned_until && new Date(caller.banned_until).getTime() > Date.now())) {
    return c.json({ error: "This account cannot create invitations" }, 403);
  }
  const isAdmin = ["admin", "superadmin"].includes(caller.app_metadata?.role);
  if (adminOnly && !isAdmin) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return c.json({ error: "Enter a valid email address" }, 400);
  }
  const token = crypto.randomUUID() + crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
  const record = { email, token_hash: tokenHash, expires_at: expiresAt, created_by: caller.id };
  const table = kvClient().from("network_invitations");
  const { error } = isAdmin
    ? await table.upsert(record, { onConflict: "email" })
    : await table.insert(record);
  if (error?.code === "23505") return c.json({ error: "An invitation already exists for this email. Ask an administrator to replace it." }, 409);
  if (error) return c.json({ error: "Unable to create invitation" }, 500);
  return c.json({ email, token, expiresAt });
}
app.post(`${BASE}/invitations`, c => createInvitation(c, false));
app.post(`${BASE}/admin/invitations`, c => createInvitation(c, true));

app.post(`${BASE}/admin/invitations/open`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller || caller.app_metadata?.role !== "superadmin") return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json().catch(() => ({}));
  const customCode = typeof body.code === 'string' ? body.code.trim() : '';
  if (customCode && !/^[a-zA-Z0-9_-]{6,64}$/.test(customCode)) return c.json({ error: 'Use 6–64 letters, numbers, underscores or hyphens' }, 400);
  const token = customCode || crypto.randomUUID() + crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
  const links = kvClient().from("network_registration_links");
  const { error } = await links.insert({
    token_hash: tokenHash,
    label: customCode || "Group invitation",
    expires_at: expiresAt,
    created_by: caller.id,
  });
  if (error?.code === "23505") return c.json({ error: "This code already exists. Choose a different code." }, 409);
  if (error) return c.json({ error: "Unable to create registration link" }, 500);
  return c.json({ token, expiresAt });
});

// Preserve explicit admin-created accounts without signing the admin out.
app.post(`${BASE}/admin/users`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller || !["admin", "superadmin"].includes(caller.app_metadata?.role)) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  const role = body.role ?? "member";
  if (!["member", "admin", "superadmin"].includes(role) || (role !== "member" && caller.app_metadata.role !== "superadmin")) return c.json({ error: "Forbidden" }, 403);
  if (typeof body.email !== "string" || typeof body.password !== "string" || body.password.length < 8) return c.json({ error: "Valid email and password required" }, 400);
  const email = body.email.trim().toLowerCase();
  const token = crypto.randomUUID() + crypto.randomUUID();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const tokenHash = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  const client = kvClient();
  const { error: inviteError } = await client.from("network_invitations").upsert({ email, token_hash: tokenHash, expires_at: new Date(Date.now() + 60000).toISOString(), created_by: caller.id });
  if (inviteError) return c.json({ error: "Unable to authorize account creation" }, 500);
  const { data, error } = await client.auth.admin.createUser({
    email, password: body.password, email_confirm: true,
    app_metadata: { role },
    user_metadata: { full_name: body.fullName, title: body.title, church: body.church, location: body.location, onboarding_complete: false, invitation_token: token },
  });
  if (error) {
    await client.from("network_invitations").delete().eq("email", email).eq("token_hash", tokenHash);
    return c.json({ error: error.message }, 400);
  }
  return c.json({ id: data.user.id });
});

// Registration is always invite-only; retired openRegistration values cannot reopen it.
// Feature flags live server-side so the superadmin switch applies to every client.
app.get(`${BASE}/settings`, async (c) => c.json({
  openRegistration: false,
  inviteOnly: true,
  photoStoriesEnabled: (await kv.get("photo_stories_enabled")) !== false,
  groupMessagesEnabled: (await kv.get("group_messages_enabled")) === 1 ? 1 : 0,
  savedPostsEnabled: (await kv.get("saved_posts_enabled")) === 1 ? 1 : 0,
}));
app.put(`${BASE}/settings`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller || caller.app_metadata?.role !== "superadmin") return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json();
  if ((body.photoStoriesEnabled !== undefined && typeof body.photoStoriesEnabled !== 'boolean') ||
      (body.groupMessagesEnabled !== undefined && body.groupMessagesEnabled !== 0 && body.groupMessagesEnabled !== 1) ||
      (body.savedPostsEnabled !== undefined && body.savedPostsEnabled !== 0 && body.savedPostsEnabled !== 1) ||
      (body.photoStoriesEnabled === undefined && body.savedPostsEnabled === undefined && body.groupMessagesEnabled === undefined)) return c.json({ error: 'Invalid feature setting' }, 400);
  if (body.photoStoriesEnabled !== undefined) await kv.set('photo_stories_enabled', body.photoStoriesEnabled);
  if (body.groupMessagesEnabled !== undefined) await kv.set('group_messages_enabled', body.groupMessagesEnabled);
  if (body.savedPostsEnabled !== undefined) await kv.set('saved_posts_enabled', body.savedPostsEnabled);
  return c.json({ groupMessagesEnabled: (await kv.get('group_messages_enabled')) === 1 ? 1 : 0, openRegistration: false, inviteOnly: true, photoStoriesEnabled: (await kv.get('photo_stories_enabled')) !== false, savedPostsEnabled: (await kv.get('saved_posts_enabled')) === 1 ? 1 : 0 });
});

// ── Analytics ────────────────────────────────────────────────────────────
// From-scratch usage tracking: sessions + pageviews as flat KV blobs
// (same pattern as posts/orgs), pruned to a rolling 90 days on every write
// so they stay bounded with no cron job. Admin/superadmin activity is
// excluded — the client never calls these routes while signed in as one
// (see src/lib/analytics.ts), and these routes double-check server-side.

const ANALYTICS_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

// Sessions are keyed off lastSeenAt (most recent activity) and pageviews off
// ts — a single {ts} assumption here previously caused every session record
// to read as instantly expired (missing field -> Invalid Date -> NaN, which
// always fails > cutoff), wiping analytics_sessions down to nothing on every
// write.
function pruneAnalytics<T>(events: T[], getTs: (e: T) => string): T[] {
  const cutoff = Date.now() - ANALYTICS_WINDOW_MS;
  return events.filter(e => new Date(getTs(e)).getTime() > cutoff);
}

async function isExcludedFromAnalytics(authHeader: string | undefined): Promise<boolean> {
  if (!authHeader) return false;
  const caller = await getCallerUser(authHeader);
  return excluded(caller);
}

app.post(`${BASE}/analytics/session`, async (c) => {
  if (await isExcludedFromAnalytics(c.req.header("Authorization"))) return c.json({ ok: true });
  const caller = await getCallerUser(c.req.header("Authorization"));
  const body = await c.req.json();
  const sessionId = String(body.sessionId ?? "").trim();
  if (!sessionId) return c.json({ error: "sessionId is required" }, 400);
  const country = "Unknown"; // No IP geolocation or third-party IP sharing.
  const sessions = pruneAnalytics(await kv.get("analytics_sessions") ?? [], (s: any) => s.lastSeenAt);
  const now = new Date().toISOString();
  const existing = sessions.find((s: any) => s.sessionId === sessionId);
  const record = {
    sessionId,
    userId: caller?.id ?? null,
    startedAt: existing?.startedAt ?? now,
    lastSeenAt: now,
    deviceType: ["mobile", "tablet", "desktop"].includes(body.deviceType) ? body.deviceType : "desktop",
    os: String(body.os ?? "Other"),
    browser: String(body.browser ?? "Other"),
    country,
    pageViews: existing?.pageViews ?? 0,
  };
  await kv.set("analytics_sessions", [record, ...sessions.filter((s: any) => s.sessionId !== sessionId)]);
  return c.json({ ok: true });
});

app.post(`${BASE}/analytics/pageview`, async (c) => {
  if (await isExcludedFromAnalytics(c.req.header("Authorization"))) return c.json({ ok: true });
  const body = await c.req.json();
  const sessionId = String(body.sessionId ?? "").trim();
  const view = String(body.view ?? "").trim();
  if (!sessionId || !view) return c.json({ ok: true });
  const now = new Date().toISOString();
  const sessions = pruneAnalytics(await kv.get("analytics_sessions") ?? [], (s: any) => s.lastSeenAt);
  const sessionExists = sessions.some((s: any) => s.sessionId === sessionId);
  if (sessionExists) {
    await kv.set("analytics_sessions", sessions.map((s: any) =>
      s.sessionId === sessionId ? { ...s, lastSeenAt: now, pageViews: (s.pageViews ?? 0) + 1 } : s
    ));
  }
  const pageviews = pruneAnalytics(await kv.get("analytics_pageviews") ?? [], (p: any) => p.ts);
  await kv.set("analytics_pageviews", [{ sessionId, view, ts: now }, ...pageviews]);
  return c.json({ ok: true });
});

app.post(`${BASE}/analytics/heartbeat`, async (c) => {
  if (await isExcludedFromAnalytics(c.req.header("Authorization"))) return c.json({ ok: true });
  const body = await c.req.json();
  const sessionId = String(body.sessionId ?? "").trim();
  if (!sessionId) return c.json({ ok: true });
  const sessions = pruneAnalytics(await kv.get("analytics_sessions") ?? [], (s: any) => s.lastSeenAt);
  await kv.set("analytics_sessions", sessions.map((s: any) =>
    s.sessionId === sessionId ? { ...s, lastSeenAt: new Date().toISOString() } : s
  ));
  return c.json({ ok: true });
});

// Admin-only snapshot of signed-in members currently using the site. Presence
// comes from the app heartbeat and expires after five minutes.
app.get(`${BASE}/analytics/active-users`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Forbidden" }, 403);

  const cutoff = Date.now() - 5 * 60 * 1000;
  const users = await listAuthUsers();
  const active = users.filter((u:any)=>!excluded(u))
    .map((u: any) => ({ u, lastActiveAt: u.user_metadata?.lastActiveAt }))
    .filter(({ u, lastActiveAt }: any) => {
      const lastActiveMs = lastActiveAt ? new Date(lastActiveAt).getTime() : 0;
      return !!u.confirmed_at && u.user_metadata?.status !== "suspended" && lastActiveMs > cutoff;
    })
    .sort((a: any, b: any) => new Date(b.lastActiveAt).getTime() - new Date(a.lastActiveAt).getTime())
    .map(({ u, lastActiveAt }: any) => ({
      userId: u.id,
      name: u.user_metadata?.full_name ?? u.user_metadata?.name ?? "Unknown",
      avatarUrl: u.user_metadata?.avatar_url ?? u.user_metadata?.avatarUrl ?? "",
      title: u.user_metadata?.title ?? "",
      church: u.user_metadata?.church ?? "",
      lastActiveAt,
    }));

  return c.json(active);
});

// Shared by GET /analytics/summary (network-wide, or scoped to one user via
// ?userId=) — factored out so per-user analytics reuses the exact same
// aggregation instead of a parallel implementation drifting out of sync.
function buildAnalyticsSummary(sessions: any[], pageviews: any[], days = 90) {
  const totalMinutes = totalSessionMinutes(sessions, days);

  function countBy(items: any[], key: string): { name: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const item of items) {
      const k = item[key] || "Unknown";
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  }

  const byDevice = { desktop: 0, mobile: 0, tablet: 0 };
  for (const s of sessions) {
    if (s.deviceType === "mobile") byDevice.mobile++;
    else if (s.deviceType === "tablet") byDevice.tablet++;
    else byDevice.desktop++;
  }

  const topPagesCounts = new Map<string, number>();
  for (const p of pageviews) {
    topPagesCounts.set(p.view, (topPagesCounts.get(p.view) ?? 0) + 1);
  }
  const topPages = [...topPagesCounts.entries()].map(([view, count]) => ({ view, count })).sort((a, b) => b.count - a.count).slice(0, 10);

  const dailyMap = new Map<string, { sessions: Set<string>; pageViews: number }>();
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    dailyMap.set(d, { sessions: new Set(), pageViews: 0 });
  }
  for (const s of sessions) {
    const d = s.startedAt.slice(0, 10);
    if (dailyMap.has(d)) dailyMap.get(d)!.sessions.add(s.sessionId);
  }
  for (const p of pageviews) {
    const d = p.ts.slice(0, 10);
    if (dailyMap.has(d)) dailyMap.get(d)!.pageViews++;
  }
  const dailyTrend = [...dailyMap.entries()]
    .map(([date, v]) => ({ date, sessions: v.sessions.size, pageViews: v.pageViews }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const uniqueVisitors = new Set(sessions.map((s: any) => s.userId ?? s.sessionId)).size;

  return {
    totals: {
      sessions: sessions.length,
      pageViews: pageviews.length,
      uniqueVisitors,
      timeOnSiteMinutes: Math.round(totalMinutes),
      avgSessionMinutes: sessions.length > 0 ? Math.round((totalMinutes / sessions.length) * 10) / 10 : 0,
    },
    byDevice,
    byBrowser: countBy(sessions, "browser").slice(0, 8),
    byOS: countBy(sessions, "os").slice(0, 8),
    byCountry: countBy(sessions, "country").slice(0, 10),
    topPages,
    dailyTrend,
  };
}

app.get(`${BASE}/analytics/summary`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Forbidden" }, 403);

  const userId = c.req.query("userId");
  const days = analyticsWindowDays(c.req.query("days"), 90);
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  let sessions = pruneAnalytics(await kv.get("analytics_sessions") ?? [], (s: any) => s.lastSeenAt);
  let pageviews = pruneAnalytics(await kv.get("analytics_pageviews") ?? [], (p: any) => p.ts);
  const hidden = new Set((await listAuthUsers()).filter(excluded).map((u:any)=>u.id));
  sessions = sessions.filter((s:any)=>!hidden.has(s.userId) && Date.parse(s.lastSeenAt) >= cutoff);
  pageviews = pageviews.filter((p:any)=>Date.parse(p.ts) >= cutoff);
  const visibleSessions = new Set(sessions.map((s:any)=>s.sessionId));
  pageviews = pageviews.filter((p:any)=>visibleSessions.has(p.sessionId));
  if (userId) {
    sessions = sessions.filter((s: any) => s.userId === userId);
    const sessionIds = new Set(sessions.map((s: any) => s.sessionId));
    pageviews = pageviews.filter((p: any) => sessionIds.has(p.sessionId));
  }

  return c.json(buildAnalyticsSummary(sessions, pageviews, days));
});

// Ranked list of signed-in users by activity — anonymous/signed-out
// sessions have no userId and are excluded here (they still count toward
// the network-wide totals above, just can't be attributed to a person).
app.get(`${BASE}/analytics/users`, async (c) => {
  const caller = await getCallerUser(c.req.header("Authorization"));
  if (!caller) return c.json({ error: "Must be signed in" }, 401);
  if (callerRole(caller) !== "superadmin") return c.json({ error: "Forbidden" }, 403);

  const days = analyticsWindowDays(c.req.query("days"), 30);
  const sessions = pruneAnalytics(await kv.get("analytics_sessions") ?? [], (s: any) => s.lastSeenAt);
  const pageviews = pruneAnalytics(await kv.get("analytics_pageviews") ?? [], (p: any) => p.ts);
  const users = await listAuthUsers();
  const usersById = new Map<string, any>(users.map((user: any) => [String(user.id), user] as const));
  const rows = buildMemberActivity(sessions, pageviews, days).filter((stats) => {
    const user = usersById.get(stats.userId);
    return !!user && !excluded(user);
  }).map(({ userId, ...stats }) => {
    const u = usersById.get(userId) as any;
    return {
      userId,
      name: u?.user_metadata?.full_name ?? u?.user_metadata?.name ?? "Unknown",
      avatarUrl: u?.user_metadata?.avatar_url ?? u?.user_metadata?.avatarUrl ?? "",
      ...stats,
    };
  });

  return c.json(rows);
});

// Reuse each collection's visibility and blocking rules before pagination.
app.get(`${BASE}/feed`, async c => {
  const sources = [
    { collection: "posts", kind: "post" },
    { collection: "events", kind: "event" },
    { collection: "blog-posts", kind: "blogPost" },
  ] as const;
  const authorization = c.req.header("Authorization") ?? "";
  // Older clients handle only posts, events, and articles.
  const includeResources = c.req.query("includeResources") === "true" && !c.req.query("orgId") && !c.req.query("hashtag");
  const [responses, resources] = await Promise.all([
    Promise.all(sources.map(({ collection }) => app.request(`https://internal.invalid${BASE}/${collection}`, { headers: { Authorization: authorization } }))),
    includeResources ? kv.get("resources") : [],
  ]);
  if (responses.some(response => !response.ok)) return c.json({ error: "Unable to load feed" }, 503);
  const collections = await Promise.all(responses.map(response => response.json())) as any[][];
  const entries: TimelineItem[] = sources.flatMap(({ kind }, index) => collections[index].map(item => ({
    kind,
    id: String(item.id),
    createdAt: item.createdAt ?? "",
    pinned: kind === "post" && item.pinned === true,
    value: item,
  })));
  if (Array.isArray(resources) && resources.length) {
    const caller = await getCallerUser(authorization);
    if (!caller) return c.json({ error: "Sign in to access FMCI Network" }, 401);
    const blocked = new Set(await getBlockedIds(caller.id));
    const visibleResources = resources.filter((resource: any) =>
      resource.showInMainFeed !== false && Number.isFinite(Date.parse(resource.createdAt)) && !blocked.has(resource.createdBy)
    );
    const resourceReactionIds = visibleResources.map((resource: any) => `resource:${resource.id}`);
    const { data: resourceReactionRows, error: resourceReactionError } = resourceReactionIds.length
      ? await kvClient().rpc("post_reaction_totals", { p_post_ids: resourceReactionIds, p_user: caller.id })
      : { data: [], error: null };
    if (resourceReactionError) return c.json({ error: "Unable to load resource reactions" }, 503);
    const reactionsByResource = new Map((resourceReactionRows ?? []).map((row: any) => [row.post_id, row]));
    for (const resource of visibleResources) {
      const { id, title, type, category, img, url, description, submittedByName, createdBy, createdAt } = resource;
      const reactionRow = reactionsByResource.get(`resource:${id}`) as any;
      entries.push({ kind: "resource", id: String(id), createdAt, pinned: false,
        value: { id, title, type, category, img, url, description, submittedByName, createdBy,
          reactions: reactionRow?.counts ?? { amen: 0, pray: 0, heart: 0 }, myReaction: reactionRow?.my_reaction ?? null } });
    }
  }
  try { return c.json(paginateFeed(entries, { cursor:c.req.query('cursor'),limit:c.req.query('limit'),orgId:c.req.query('orgId'),hashtag:c.req.query('hashtag') })); }
  catch { return c.json({error:'Invalid feed pagination request'},400); }
});

Deno.serve(app.fetch);
