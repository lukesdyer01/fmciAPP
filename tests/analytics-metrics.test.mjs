import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyticsWindowDays, buildMemberActivity, totalSessionMinutes } from '../supabase/functions/dynamic-endpoint/analyticsMetrics.ts'

const now = Date.parse('2026-12-31T00:00:00.000Z')
const daysAgo = days => new Date(now - days * 24 * 60 * 60 * 1000).toISOString()

test('member activity ranks 30-day page views and reports sessions, clipped time, and recency', () => {
  const sessions = [
    { userId: 'a', sessionId: 'a1', startedAt: daysAgo(31), lastSeenAt: daysAgo(1) },
    { userId: 'a', sessionId: 'a2', startedAt: daysAgo(4), lastSeenAt: daysAgo(3) },
    { userId: 'b', sessionId: 'b1', startedAt: daysAgo(2), lastSeenAt: daysAgo(1) },
    { userId: 'old', sessionId: 'old1', startedAt: daysAgo(40), lastSeenAt: daysAgo(31) },
  ]
  const pageviews = [
    ...Array.from({ length: 3 }, (_, i) => ({ sessionId: 'a1', ts: new Date(now - (i + 1) * 60_000).toISOString() })),
    { sessionId: 'a2', ts: daysAgo(3) },
    { sessionId: 'a2', ts: daysAgo(31) },
    { sessionId: 'b1', ts: daysAgo(1) },
    { sessionId: 'old1', ts: daysAgo(31) },
  ]

  const rows = buildMemberActivity(sessions, pageviews, 30, now)
  assert.deepEqual(rows.map(row => [row.userId, row.pageViews, row.sessions]), [
    ['a', 4, 2], ['b', 1, 1],
  ])
  assert.equal(rows[0].timeOnSiteMinutes, 30 * 24 * 60)
  assert.equal(rows[0].lastSeenAt, daysAgo(1))
})

test('member activity uses sessions when no page views exist and excludes invalid or anonymous sessions', () => {
  const rows = buildMemberActivity([
    { userId: 'member', sessionId: 's1', startedAt: daysAgo(1), lastSeenAt: daysAgo(1) },
    { userId: null, sessionId: 'anonymous', startedAt: daysAgo(1), lastSeenAt: daysAgo(1) },
    { userId: 'bad', sessionId: 'bad', startedAt: 'bad', lastSeenAt: 'bad' },
  ], [], 30, now)

  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0], {
    userId: 'member', sessions: 1, pageViews: 0, timeOnSiteMinutes: 0, lastSeenAt: daysAgo(1),
  })
})

test('session duration is clipped to the requested window and future times add nothing', () => {
  const sessions = [
    { startedAt: daysAgo(40), lastSeenAt: daysAgo(1) },
    { startedAt: daysAgo(1), lastSeenAt: new Date(now + 60_000).toISOString() },
  ]
  assert.equal(totalSessionMinutes(sessions, 30, now), 30 * 24 * 60)
  assert.equal(analyticsWindowDays('30', 90), 30)
  assert.equal(analyticsWindowDays('300', 90), 90)
})
