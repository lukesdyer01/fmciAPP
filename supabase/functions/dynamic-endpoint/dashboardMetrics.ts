export function calculateDashboardMetrics(
  posts: any[],
  reports: any[],
  users: any[],
  now = Date.now(),
) {
  const date = new Date(now)
  const mondayOffset = (date.getUTCDay() + 6) % 7
  date.setUTCDate(date.getUTCDate() - mondayOffset)
  date.setUTCHours(0, 0, 0, 0)
  const weekStart = date.getTime()

  const testUserIds = new Set(
    users
      .filter((user) =>
        [user?.user_metadata?.name, user?.user_metadata?.full_name, user?.email]
          .some((value) => typeof value === "string" && /test/i.test(value)),
      )
      .map((user) => user.id),
  )
  const realPosts = posts.filter((post) =>
    !testUserIds.has(post.authorId) &&
    !(typeof post.author === "string" && /test/i.test(post.author)) &&
    !(typeof post.author?.name === "string" && /test/i.test(post.author.name)),
  )
  const currentPosts = realPosts.filter((post) => {
    const createdAt = Date.parse(post.createdAt ?? "")
    return Number.isFinite(createdAt) && createdAt >= weekStart && createdAt <= now
  })
  const prayerRequests = realPosts.filter((post) => post.type === "prayer")

  return {
    postsThisWeek: currentPosts.length,
    prayerRequests: prayerRequests.length,
    unansweredPrayerRequests: prayerRequests.filter(
      (post) => (post.prayerStatus ?? "unanswered") === "unanswered",
    ).length,
    openReports: reports.filter((report) => report.status === "open").length,
  }
}
