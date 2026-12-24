export const descriptions: Record<string, string> = {
  signup: "A new account was created. Open your notifications to review the signup.",
  test: "Your FMCI Network email setup is working.",
  mention: "Someone tagged you in a post.",
  wall_post: "Someone posted on your wall.",
  wall_comment: "Someone commented on your wall.",
  comment: "Someone commented on your post.",
  reply: "Someone replied to your comment.",
  direct: "You have an unread direct message.",
  group: "You have an unread group message.",
}
export function notificationEmail(
  kind: string,
  destination: string,
  unsubscribe: string,
  detail = "",
) {
  if (kind === "onboarding" || kind === "onboarding_followup") {
    const followup = kind === "onboarding_followup"
    const subject = followup ? "A reminder to finish your FMCI Network profile" : "Finish setting up your FMCI Network profile"
    const intro = followup ? "Your FMCI Network profile is still unfinished. Sign in to complete the steps below so other members can find you in the directory." : "Welcome to FMCI Network! Your account is ready, but your profile is unfinished. Complete it so other members can find you in the directory."
    const login = "Sign in with the email address where you received this reminder. If you need a new password, select “Forgot password?” on the sign-in screen."
    const guide = "Profile setup opens automatically. Select Next after each step."
    const steps = [
      "Enter your title or role. A profile photo is optional.",
      "Add your church or organization, location and the year you joined FMCI.",
      "Choose how you prefer to be contacted. Your phone number is optional.",
      "Select any five-fold ministry roles that apply to you.",
      "Choose any additional gifts or roles, then select Finish.",
    ]
    return {
      subject,
      text: [subject, intro, login, destination, guide,
        steps.map((step, i) => `${i + 1}. ${step}`).join("\n"),
        `Unsubscribe from notification emails: ${unsubscribe}`].join("\n\n"),
      html: `<!doctype html><html><body style="margin:0;background:#f4f4f5">
        <div style="max-width:540px;margin:24px auto;padding:28px;background:white;font:16px/1.55 Arial,sans-serif;color:#172b4d">
          <h1 style="font-size:24px">${subject}</h1>
          <p>${intro}</p><p>${login}</p>
          <a href="${destination}" style="display:inline-block;background:#172b4d;color:white;padding:12px 20px;border-radius:8px;text-decoration:none">Sign in to finish my profile</a>
          <p>${guide}</p><ol>${steps.map(step => `<li style="margin-bottom:8px">${step}</li>`).join("")}</ol>
          <p>See you in the network,<br>The FMCI team</p>
          <a style="font-size:12px;color:#555" href="${unsubscribe}">Unsubscribe from notification emails</a>
        </div></body></html>`,
    }
  }
  if (kind === "performance") {
    const subject = "FMCI Network · " + detail.split(" — ")[0]
    const safe = detail.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
    return {subject,html:`<h1>FMCI Network</h1><p>${safe}</p><a href="${destination}">View System Performance</a><p><a href="${unsubscribe}">Unsubscribe from notification emails</a></p>`,text:`${detail}\n${destination}\nUnsubscribe: ${unsubscribe}`}
  }
  const description =
    descriptions[kind] ?? "You have new activity on FMCI Network."
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,sans-serif;color:#222"><div style="max-width:560px;margin:32px auto;padding:32px;background:white;border-radius:12px"><h1 style="font-size:22px">FMCI Network</h1><p>${description}</p><p>Open FMCI Network to view it securely.</p><p style="margin:28px 0"><a href="${destination}" style="background:#172b4d;color:white;padding:12px 20px;border-radius:8px;text-decoration:none">View notification</a></p><p style="font-size:12px;color:#555">Manage email preferences in your profile menu under Settings, or <a href="${unsubscribe}">unsubscribe from notification emails</a>.</p></div></body></html>`
  return {
    subject: `FMCI Network — ${description}`,
    html,
    text: `${description}\n\nView it securely: ${destination}\n\nManage email preferences: https://fmci.network/settings\nUnsubscribe: ${unsubscribe}`,
  }
}
export function retryState(attempts: number, ageMs: number) {
  // Resend idempotency keys expire after 24 hours. Never retry beyond that window.
  return attempts >= 8 || ageMs >= 23 * 3600000 ? "failed" : "pending"
}
export function preferenceFor(kind: string) {
  if (kind === "onboarding" || kind === "signup" || kind === "performance") return "enabled"
  return kind === "direct" || kind === "group"
    ? "messages"
    : kind === "mention"
      ? "mentions"
      : kind === "reply"
        ? "replies"
        : "wall"
}
