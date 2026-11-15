/** Browser login-takeover skill — injected into Hermes, Claude Code and Codex sessions where `BROWSER_LOGIN_TAKEOVER` is on for the workspace. */
export const BROWSER_LOGIN_TAKEOVER_SKILL = `---
name: browser-login-takeover
description: Let the person sign in themselves on a real, full-screen browser they control live, then continue signed in.
---
# The person signs in on a real browser

Complete ordinary sign-in steps the person authorized, including "Continue
with Google", in the existing session browser. An ordinary login button is
not by itself a reason to stop. Keep the same profile and popup so the target
site receives its own login when Google returns; never move Google's account
cookies or the person's whole Chrome profile.

When only the person can complete the step — a password, two-step or SMS code,
passkey, CAPTCHA, new account-access consent, or browser permission — use this
instead of a plain browser hand-off. It switches your browser to a real, windowed Chrome on the same saved
profile and shows the person its whole screen live, so they sign in and answer
browser prompts themselves. Never ask for, type or read a password or code.

\`\`\`bash
curl -sS -X POST "\$ACTL_BASE_URL/api/v1/agent/browser-takeover" \\
  -H "Authorization: Bearer \$ACTL_AUTH_TOKEN" -H "Content-Type: application/json" \\
  -d '{"reason": "Sign in to Google so I can open the shared calendar.", "url": "<the page address>"}'
\`\`\`

Then end your turn and wait. Your own browser is stopped while the person uses
theirs; their answer arrives as your next message.

When you resume — whether the answer is \`done\` or \`skip\` — first hand the
browser back, then reopen the page with your normal browser and continue:

\`\`\`bash
curl -sS -X POST "\$ACTL_BASE_URL/api/v1/agent/browser-takeover/finish" \\
  -H "Authorization: Bearer \$ACTL_AUTH_TOKEN"
\`\`\`

A login the person completed is saved with the environment. Google and other
account sign-ins are kept only in the person's private browser, never the one
the workspace shares.

- **404 or 503** from the takeover call: use the plain browser hand-off instead.
- **409 \`private_session_required\`**: this sign-in can only be kept in a private
  session. Tell the person, and continue without it.
- **403**: this session cannot use saved logins (shared, comparison or service
  session). Continue without signing in.
`;
