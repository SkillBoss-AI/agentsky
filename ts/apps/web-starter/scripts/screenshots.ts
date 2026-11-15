// Light and dark screenshots of the built starter at 375px and 1440px, against the loopback mock API.
// Usage: npx vite-node scripts/screenshots.ts <output dir>
// Builds dist/ pointed at the mock, serves it with `vite preview`, and drives it with Playwright (system Chrome).
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { API_KEY, CLIENT_ID, startMockApi } from "../test/mock-api";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, "..");
const out = path.resolve(process.argv[2] ?? path.join(app, "screenshots"));
const MOCK_PORT = 47811;
const PREVIEW_PORT = 47812;

async function main() {
  mkdirSync(out, { recursive: true });
  const api = await startMockApi({ port: MOCK_PORT });
  const env = { ...process.env, VITE_AGENTSKY_API_URL: api.apiUrl, VITE_AGENTSKY_ISSUER_URL: api.url, VITE_AGENTSKY_CLIENT_ID: CLIENT_ID };
  execFileSync("npx", ["vite", "build", "--logLevel", "warn"], { cwd: app, env, stdio: "inherit" });
  const preview = spawn("npx", ["vite", "preview", "--port", String(PREVIEW_PORT), "--strictPort", "--host", "127.0.0.1"], { cwd: app, env, stdio: "ignore" });
  const base = `http://127.0.0.1:${PREVIEW_PORT}/`;
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(base).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const shots: string[] = [];
  const errors: string[] = [];
  try {
    for (const width of [375, 1440]) {
      for (const scheme of ["light", "dark"] as const) {
        const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 900 }, colorScheme: scheme, deviceScaleFactor: 2 });
        const page = await context.newPage();
        page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`${width}/${scheme}: ${m.text()}`); });
        page.on("pageerror", (e) => errors.push(`${width}/${scheme}: ${e.message}`));
        const shot = async (name: string) => {
          const file = path.join(out, `${name}-${width}-${scheme}.png`);
          await page.screenshot({ path: file, fullPage: false });
          shots.push(file);
        };
        await page.goto(base);
        await page.getByRole("button", { name: "Sign in with AgentSky" }).waitFor();
        await shot("01-sign-in");
        await page.fill("#api-key", API_KEY);
        await page.getByRole("button", { name: "Use API key" }).click();
        await page.getByLabel("Workspace").waitFor();
        await openSession(page, width);
        await say(page, width, "Write a file with the quarterly report");
        await page.getByText("You said: Write a file with the quarterly report").waitFor();
        await say(page, width, "Now ask me which colour the logo should be");
        await page.getByRole("region", { name: "Question" }).waitFor();
        await page.waitForTimeout(150);
        await shot("02-session-question");
        if (width === 375) {
          await page.getByRole("button", { name: "Details" }).click();
          await page.getByRole("link", { name: "Quarterly report" }).waitFor();
          await shot("03-details");
          await page.getByRole("button", { name: "Chat" }).click();
        }
        await page.getByRole("region", { name: "Question" }).getByRole("button", { name: "Green" }).click();
        await page.getByText("Making the logo Green.").waitFor();
        await page.waitForTimeout(150);
        await shot("04-answered");
        await context.close();
      }
    }
  } finally {
    await browser.close();
    preview.kill();
    await api.close();
  }
  console.log(shots.map((s) => path.relative(process.cwd(), s)).join("\n"));
  if (errors.length) {
    console.error(`console errors:\n${errors.join("\n")}`);
    process.exitCode = 1;
  }
}

async function openSession(page: Page, width: number) {
  if (width === 375) await page.getByRole("button", { name: "Sessions" }).click();
  const create = page.getByRole("button", { name: "New session" });
  await page.waitForFunction(() => !!document.querySelector("#agent option"));
  await create.click();
  await page.getByText("Send a message to start.").waitFor();
}

async function say(page: Page, _width: number, text: string) {
  await page.fill("#message", text);
  await page.getByRole("button", { name: "Send" }).click();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
