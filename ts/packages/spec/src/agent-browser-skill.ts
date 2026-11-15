/** Agent-browser skill — injected into Claude Code and Codex sessions at provision time. */
export const AGENT_BROWSER_SKILL = `---
name: agent-browser
description: Automate the web using the persistent Chromium browser that already carries this workspace's saved logins.
---
# Persistent browser with saved logins

This session has a persistent Chromium browser profile. The profile directory
is in the \`AGENT_BROWSER_PROFILE\` environment variable and already contains
cookies and localStorage for sites the workspace owner has connected.

## Launching a browser

Use \`agent-browser\` to open URLs — it picks up \`AGENT_BROWSER_PROFILE\`
automatically:

\`\`\`bash
agent-browser open <url>
\`\`\`

For Playwright-based automation (Python), connect to the already-running browser
via CDP instead of launching a new process. Read the DevToolsActivePort file to
get the port, then connect:

\`\`\`python
from playwright.sync_api import sync_playwright
import os, pathlib

profile_dir = os.environ["AGENT_BROWSER_PROFILE"]
# Start the browser if it is not yet running.
if not (pathlib.Path(profile_dir) / "DevToolsActivePort").exists():
    import subprocess
    subprocess.run(["agent-browser", "open", "about:blank"], check=True)
port = (pathlib.Path(profile_dir) / "DevToolsActivePort").read_text().splitlines()[0].strip()
with sync_playwright() as p:
    browser = p.chromium.connect_over_cdp(f"http://127.0.0.1:{port}")
    ctx = browser.contexts[0]
    page = ctx.new_page()
    page.goto("https://example.com")
    # … automate …
    page.close()
    # Do NOT call browser.close() or ctx.close() — the platform manages Chrome.
\`\`\`

## When only the person can do it

Carry out ordinary sign-in steps the person authorized, including clicking
"Continue with Google" and choosing the account they named. Keep the same
browser, profile and popup: the target site receives its own login after the
provider returns. Never export Google's account cookies to another browser.
For Google's own pages, keep using the existing headed session browser and its
profile; do not start a second browser or move the person's Chrome profile.

Some steps need the person themselves: a CAPTCHA, a two-step or SMS code,
a passkey, a new account-access consent or permission grant, or a payment
confirmation. Do not try to solve, guess or bypass them. Leave the page
open on that step (do not close it) and hand the browser to the person:

\`\`\`bash
curl -sS -X POST "\$ACTL_BASE_URL/api/v1/agent/browser-handoff" \\
  -H "Authorization: Bearer \$ACTL_AUTH_TOKEN" -H "Content-Type: application/json" \\
  -d '{"reason": "Google asks for a two-step code to sign in.", "url": "<the page address>"}'
\`\`\`

Then end your turn and wait. The person takes over the same browser, finishes
the step and hands it back; their answer arrives as your next message. \`done\`
means look at the page again and continue; \`skip\` means it could not be done.
Logins they complete are saved like any other.

## Rules

- **Never call \`launch_persistent_context\` on \`AGENT_BROWSER_PROFILE\`.** Doing
  so starts a second Chrome process on the same profile directory, which kills
  the platform-managed browser and causes the workspace's saved logins to be
  lost at end of turn. Always drive the already-running browser via CDP as shown
  above, or use \`agent-browser\` commands.
- **Never sign out, clear cookies, or change account settings** on a signed-in
  site. The profile is shared across turns; signing out removes the saved login
  for the whole session.
- **Never call \`browser.close()\` or \`ctx.close()\`** — use \`page.close()\` only.
  The platform keeps Chrome running across turns to preserve session cookies.
- Use this browser for all web tasks. Do not use the Browserbase session browser
  (\`/workspace/.browser-skill/\`) — that is for Arena comparison tasks only.
- Run \`agent-browser --version\` to confirm availability.
`;
