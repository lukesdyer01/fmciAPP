import { useEffect, useRef } from "react"
import { Capacitor } from "@capacitor/core"
import { projectId } from "../../utils/supabase/info"

let token = ""
let pending: object[] = []
let timer = 0
let started = false
const platform =
  Capacitor.getPlatform() === "ios"
    ? "ios"
    : matchMedia("(max-width:768px)").matches
      ? "mobile"
      : "desktop"
const flush = () => {
  clearTimeout(timer)
  timer = 0
  if (!token || !pending.length) return
  void fetch(
    `https://${projectId}.supabase.co/functions/v1/dynamic-endpoint/performance`,
    {
      method: "POST",
      keepalive: true,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(pending.splice(0)),
    },
  ).catch(() => {})
}
export function measure(metric: string, value: number, area = "site") {
  if (!token || !Number.isFinite(value) || value < 0 || value > 3600000) return
  pending.push({ metric, value, area, platform })
  if (pending.length >= 40) flush()
  else if (!timer) timer = window.setTimeout(flush, 5000)
}
export function enableMetrics(access: string) {
  if (!access) pending = []
  token = access
  if (!token || started) return
  started = true
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) queueMicrotask(flush)
  })
  window.addEventListener("pagehide", flush)
  if (platform !== "ios")
    void import("web-vitals")
      .then(({ onCLS, onLCP, onINP, onTTFB }) => {
        for (const register of [onCLS, onLCP, onINP, onTTFB])
          register(({ name, value }) => {
            measure(name, value)
            if (document.hidden) flush()
          })
      })
      .catch(() => {})
}
export function useReady(area: string, ready: boolean) {
  const start = useRef(performance.now())
  const sent = useRef(false)
  useEffect(() => {
    if (!ready || sent.current) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (!document.hidden)
          measure("ready", performance.now() - start.current, area)
        sent.current = true
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [area, ready])
}
