import {enableMetrics,measure} from './performance'
import { Capacitor } from "@capacitor/core"
import { supabase } from "./supabase"
import { projectId } from "../../utils/supabase/info"

const url = `https://${projectId}.supabase.co/functions/v1/dynamic-endpoint/friction/`
let screen = "application"
let previous = ""
let changed = 0
let queue: object[] = []
let token = ""
let enabled = false
let timer = 0
function flush() {
  clearTimeout(timer)
  timer = 0
  if (!queue.length || !token) return
  void fetch(url + "events", {
    method: "POST",
    keepalive: true,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(queue.splice(0)),
  }).catch(() => {})
}
export function signal(area: string, action: string, outcome = "ok", ms = 0) {
  if (!enabled || (screen==="onboarding" && area!=="onboarding" && action!=="screen")) return
  queue.push({
    area,
    action,
    outcome,
    ms: Math.max(0, Math.min(3600000, Math.round(ms))),
    platform: Capacitor.getPlatform() === "ios" ? "ios" : "web",
  })
  if (queue.length >= 20) flush()
  else if (!timer) timer = window.setTimeout(flush, 2000)
}
export function authFailure(action: string) {
  void fetch(url + "auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  }).catch(() => {})
}
export function page(area: string) {
  if (area === screen) return
  if (previous === area && Date.now() - changed < 3000)
    signal(area, "navigation", "backtrack")
  previous = screen
  screen = area
  changed = Date.now()
  signal(area, "screen", "entered")
}
const routes = new Set(
  "feed groups events resources orgs settings posts conversations group-conversations notifications stories profile me members invitations meeting-series push reports blocks ministry-role-requests verification-requests blog-posts".split(
    " ",
  ),
)
export function requestSignal(
  path: string,
  method: string,
  outcome: string,
  ms: number,
  serverMs?:number,
) {
  const parts = path.split("?")[0].split("/")
  try {
    const pending = JSON.parse(sessionStorage.getItem('fmci-welcome-feature') || 'null')
    if (pending && Date.now()-pending.at < 7*86400000) {
      const map:Record<string,string>={ministries:'orgs',events:'events',groups:'groups',prayer:'posts'}
      if (parts[1]===map[pending.feature] && ['POST','PUT'].includes(method) && outcome==='ok') {
        signal('welcome','featureAction')
        sessionStorage.removeItem('fmci-welcome-feature')
      }
    }
  } catch {}
  let area = parts[1]
  if (!routes.has(area) || parts.includes("active")) return
  if (area === "posts" && ["prayer", "testimonies"].includes(screen))
    area = screen
  measure('api',ms,area)
  measure('errors',outcome==='network'||outcome==='failed'?100:0,area)
  if(serverMs!==undefined)measure('server',serverMs,area)
  const action =
    method === "GET"
      ? "read"
      : method === "DELETE"
        ? "delete"
        : parts.includes("comments")
          ? "comment"
          : parts.some((p) => p.startsWith("react"))
            ? "react"
            : parts.some((p) => p.includes("join"))
              ? "join"
              : parts.includes("rsvp")
                ? "rsvp"
                : parts.includes("photo")
                  ? "upload"
                  : parts.includes("messages")
                    ? "send"
                    : method === "POST"
                      ? "create"
                      : "update"
  signal(area, action, outcome, ms)
}
export function monitor() {
  let uid = ""
  supabase.auth.onAuthStateChange((event, session) => {
    const user = session?.user
    enabled =
      !!user &&
      !user.user_metadata?.analytics_opt_out &&
      ![user.email,user.user_metadata?.full_name,user.user_metadata?.name].some(v=>typeof v==="string" && /test/i.test(v)) &&
      !["admin", "superadmin"].includes(user.app_metadata?.role)
    if (!enabled || uid !== user?.id) {
      queue = []
      screen = "application"
      previous = ""
    }
    if(user?.user_metadata?.onboarding_complete===false) screen='onboarding'
    token = session?.access_token ?? ""
    uid = user?.id ?? ""
    enableMetrics(enabled && user?.user_metadata?.onboarding_complete!==false ? token : '')
    if (
      enabled &&
      event === "SIGNED_IN" &&
      user?.user_metadata?.onboarding_complete !== false
    )
      signal("login", "submit")
  })
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flush()
  })
  window.addEventListener("pagehide", flush)
  window.addEventListener("error", () => signal(screen, "runtime", "failed"))
  window.addEventListener("unhandledrejection", () =>
    signal(screen, "runtime", "failed"),
  )
  let target: Element | null = null,
    start = 0,
    n = 0
  document.addEventListener(
    "click",
    (e) => {
      const el =
        e.target instanceof Element
          ? e.target.closest("button,[role=button]")
          : null
      if (!el) return
      if (target !== el || Date.now() - start > 1500) {
        target = el
        start = Date.now()
        n = 0
      }
      if (++n === 3) signal(screen, "tap", "repeated")
    },
    true,
  )
}
