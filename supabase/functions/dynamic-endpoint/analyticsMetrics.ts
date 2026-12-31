export function analyticsWindowDays(value: unknown, fallback: number) {
  const days = Number(value)
  return Number.isInteger(days) && days >= 1 && days <= 90 ? days : fallback
}

export function buildMemberActivity(
  sessions: any[],
  pageviews: any[],
  days = 30,
  now = Date.now(),
) {
  const cutoff = now - days * 24 * 60 * 60 * 1000
  const activeSessions = sessions.filter((session) => {
    const lastSeen = Date.parse(session.lastSeenAt ?? "")
    return !!session.userId && Number.isFinite(lastSeen) && lastSeen >= cutoff && lastSeen <= now
  })
  const byUser = new Map<string, {
    userId: string
    sessions: number
    pageViews: number
    timeOnSiteMinutes: number
    lastSeenAt: string
  }>()
  const sessionOwners = new Map<string, string>()

  for (const session of activeSessions) {
    const userId = String(session.userId)
    const entry = byUser.get(userId) ?? {
      userId,
      sessions: 0,
      pageViews: 0,
      timeOnSiteMinutes: 0,
      lastSeenAt: session.lastSeenAt,
    }
    entry.sessions += 1
    const startedAt = Date.parse(session.startedAt ?? "")
    const lastSeenAt = Date.parse(session.lastSeenAt ?? "")
    if (Number.isFinite(startedAt) && Number.isFinite(lastSeenAt)) {
      const duration = Math.max(0, Math.min(lastSeenAt, now) - Math.max(startedAt, cutoff))
      entry.timeOnSiteMinutes += duration / 60_000
    }
    if (session.lastSeenAt > entry.lastSeenAt) entry.lastSeenAt = session.lastSeenAt
    byUser.set(userId, entry)
    if (session.sessionId) sessionOwners.set(String(session.sessionId), userId)
  }

  for (const pageview of pageviews) {
    const viewedAt = Date.parse(pageview.ts ?? "")
    const userId = sessionOwners.get(String(pageview.sessionId ?? ""))
    if (!userId || !Number.isFinite(viewedAt) || viewedAt < cutoff || viewedAt > now) continue
    byUser.get(userId)!.pageViews += 1
  }

  return [...byUser.values()]
    .map((entry) => ({ ...entry, timeOnSiteMinutes: Math.round(entry.timeOnSiteMinutes) }))
    .sort((a, b) =>
      b.pageViews - a.pageViews ||
      b.sessions - a.sessions ||
      b.timeOnSiteMinutes - a.timeOnSiteMinutes ||
      b.lastSeenAt.localeCompare(a.lastSeenAt),
    )
}

export function totalSessionMinutes(sessions: any[], days = 90, now = Date.now()) {
  const cutoff = now - days * 24 * 60 * 60 * 1000
  return sessions.reduce((sum: number, session: any) => {
    const startedAt = Date.parse(session.startedAt ?? "")
    const lastSeenAt = Date.parse(session.lastSeenAt ?? "")
    if (!Number.isFinite(startedAt) || !Number.isFinite(lastSeenAt)) return sum
    return sum + Math.max(0, Math.min(lastSeenAt, now) - Math.max(startedAt, cutoff)) / 60_000
  }, 0)
}
