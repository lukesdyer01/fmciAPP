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
  if (kind === "welcome") {
    const subject = "Welcome to FMCI Network — let’s grow together"
    const intro = "Your profile is ready, and we’re glad you’re here. FMCI Network is a place to connect, encourage one another, and take part in ministry together."
    const features = [
      ["Ministry pages", "Find ministries, learn what they’re doing, and request to join a community.", "https://fmci.network/?feature=ministries"],
      ["Events", "Discover gatherings, prayer calls, teachings, and events across the network.", "https://fmci.network/?feature=events"],
      ["Groups", "Join smaller communities and keep the conversation going.", "https://fmci.network/?feature=groups"],
      ["Prayer requests", "Share what you’re praying for and encourage others in prayer.", "https://fmci.network/?feature=prayer"],
    ]
    const image = "https://fmci.network/welcome-features.png"
    const text = [subject, intro, "Create a ministry space, plan an event, start or join a group, or post a prayer request. Your participation helps this community become a place where we can serve and encourage one another.", ...features.map(([title,description,url]) => title+" — "+description+" "+url), "Explore the network: "+destination, "FMCI Network · "+unsubscribe].join("\n\n")
    return {subject,text,html:`<!doctype html><html><body style="margin:0;background:#f4f2ed;font-family:Arial,sans-serif;color:#17233d"><div style="max-width:620px;margin:20px auto;background:#fff;border-radius:16px;overflow:hidden"><div style="padding:30px 32px 12px"><p style="margin:0;color:#a67813;font-weight:700;letter-spacing:1px;text-transform:uppercase;font-size:12px">FMCI Network</p><h1 style="font-size:30px;line-height:1.2;margin:12px 0">Welcome. Let’s grow together.</h1><p style="font-size:16px;line-height:1.65;color:#48546a">${intro}</p></div><img src="${image}" width="620" alt="Four illustrations showing ministry communities, an FMCI gathering, a small group conversation, and prayer" style="display:block;width:100%;height:auto"><div style="padding:25px 32px"><h2 style="font-size:20px">Find your place in the community</h2>${features.map(([title,description,url])=>`<div style="padding:14px 0;border-bottom:1px solid #ececf0"><h3 style="margin:0 0 5px;font-size:17px">${title}</h3><p style="margin:0 0 8px;line-height:1.55;color:#515b6c">${description}</p><a href="${url}" style="color:#805c0c;font-weight:700">Explore ${title.toLowerCase()} →</a></div>`).join("")}<p style="font-size:15px;line-height:1.6;margin-top:22px">Create a ministry space, plan an event, start or join a group, or post a prayer request. Your participation helps this community become a place where we can serve and encourage one another.</p><p style="text-align:center;margin:28px 0"><a href="${destination}" style="display:inline-block;background:#172b4d;color:white;text-decoration:none;padding:14px 24px;border-radius:9px;font-weight:700">Explore FMCI Network</a></p><p style="color:#626b7a">We’re glad you’re part of the community,<br><strong>The FMCI team</strong></p><p style="font-size:11px;color:#737b87">You received this email because you completed your FMCI Network profile. <a href="${unsubscribe}" style="color:#596780">Manage email preferences</a></p></div></div></body></html>`}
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
  if (kind === "onboarding" || kind === "signup" || kind === "performance" || kind === "welcome") return "enabled"
  return kind === "direct" || kind === "group"
    ? "messages"
    : kind === "mention"
      ? "mentions"
      : kind === "reply"
        ? "replies"
        : "wall"
}
