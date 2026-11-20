import { createSign, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { ComputeProvider, GuestExec, MachineStatus, ToolExecResult } from "../backend";
import { machineName } from "../ids";

export interface GcpConfig {
  project: string;
  zone: string;
  machineType: string;
  network: string;
  subnetwork?: string;
  serviceAccountEmail?: string;
  sourceImage: string;
  diskSizeGb: number;
  guestPort: number;
  /** Empty means the provider generates one and keeps it in its saved state. Never a literal in source. */
  guestToken: string;
  accessToken?: string;
  credentialsPath?: string;
  tags: string[];
}

export interface GcpDeps {
  fetch?: typeof fetch;
  getToken?: () => Promise<string>;
  /** When set, guest calls go here instead of the instance's public address. */
  guestUrl?: (machineKey: string) => string | null;
  sleep?: (ms: number) => Promise<void>;
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

/** What a workspace machine is, for the Compute Engine insert call. Boot disk is persistent (`autoDelete: false`). */
export function gcpInstanceBody(config: GcpConfig, name: string, guestToken: string): Record<string, unknown> {
  const network = config.network.startsWith("http") || config.network.startsWith("projects/") || config.network.startsWith("global/")
    ? config.network
    : `global/networks/${config.network}`;
  return {
    name,
    machineType: `zones/${config.zone}/machineTypes/${config.machineType}`,
    disks: [{
      boot: true,
      autoDelete: false,
      deviceName: name,
      initializeParams: {
        sourceImage: config.sourceImage,
        diskSizeGb: String(config.diskSizeGb),
        diskType: `zones/${config.zone}/diskTypes/pd-balanced`,
        diskName: name,
      },
    }],
    networkInterfaces: [{
      network,
      ...(config.subnetwork ? { subnetwork: config.subnetwork } : {}),
      accessConfigs: [{ name: "external-nat", type: "ONE_TO_ONE_NAT" }],
    }],
    ...(config.serviceAccountEmail ? {
      serviceAccounts: [{ email: config.serviceAccountEmail, scopes: ["https://www.googleapis.com/auth/cloud-platform"] }],
    } : {}),
    metadata: { items: [
      { key: "startup-script", value: GCP_STARTUP_SCRIPT },
      { key: "agentsky-guest-token", value: guestToken },
    ] },
    labels: { agentsky: "dedicated-vm" },
    tags: { items: config.tags },
    scheduling: { automaticRestart: true, onHostMaintenance: "MIGRATE" },
  };
}

/**
 * Guest process installed by the startup script. It checks the bearer token from
 * instance metadata and runs a command in the agent's directory with that agent's display.
 */
export const GCP_STARTUP_SCRIPT = `#!/bin/bash
set -euo pipefail
install -d -m 0755 /agentsky /var/lib/agentsky
TOKEN="$(curl -sf -H 'Metadata-Flavor: Google' \\
  http://metadata.google.internal/computeMetadata/v1/instance/attributes/agentsky-guest-token || true)"
printf '%s' "$TOKEN" > /var/lib/agentsky/guest-token
chmod 600 /var/lib/agentsky/guest-token
cat > /usr/local/bin/agentsky-guest.py << 'PY'
import json, os, subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
TOKEN = open("/var/lib/agentsky/guest-token").read()
ROOT = "/agentsky"
class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.headers.get("Authorization") != "Bearer " + TOKEN:
            return self._send(401, {"error": "unauthorized"})
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length) or b"{}")
        if self.path == "/v1/exec":
            home = safe(ROOT, body.get("cwd") or ".")
            os.makedirs(home, exist_ok=True)
            env = os.environ.copy()
            env.update({"HOME": home, "DISPLAY": str(body.get("display") or ":100"), "AGENTSKY_NAMESPACE": str(body.get("namespace") or ""), "AGENTSKY_AGENT": str(body.get("agentId") or ""), "AGENTSKY_SESSION": str(body.get("sessionId") or "")})
            try:
                done = subprocess.run(["sh", "-c", body.get("command") or "true"], cwd=home, env=env, text=True, capture_output=True, timeout=int(body.get("timeoutMs") or 30000) / 1000)
                return self._send(200, {"exitCode": done.returncode, "stdout": done.stdout[-200000:], "stderr": done.stderr[-200000:], "timedOut": False})
            except subprocess.TimeoutExpired as error:
                return self._send(200, {"exitCode": 124, "stdout": (error.stdout or "")[-200000:], "stderr": (error.stderr or "")[-200000:], "timedOut": True})
        if self.path == "/v1/write":
            path = safe(ROOT, body.get("path") or "")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            open(path, "w").write(body.get("content") or "")
            return self._send(200, {"ok": True})
        if self.path == "/v1/read":
            path = safe(ROOT, body.get("path") or "")
            if not os.path.isfile(path):
                return self._send(200, {"content": None})
            return self._send(200, {"content": open(path).read()})
        if self.path == "/v1/list":
            path = safe(ROOT, body.get("path") or ".")
            names = sorted(os.listdir(path)) if os.path.isdir(path) else []
            return self._send(200, {"names": names})
        if self.path == "/v1/browser":
            profile = safe(ROOT, body.get("profilePath") or "browser")
            os.makedirs(profile, exist_ok=True)
            session = os.path.join(profile, "session.json")
            current = json.loads(open(session).read()) if os.path.exists(session) else {"url": None}
            if body.get("url"):
                current = {"url": body["url"], "display": body.get("display")}
                open(session, "w").write(json.dumps(current))
            return self._send(200, {"display": body.get("display"), "url": current.get("url")})
        self._send(404, {"error": "not_found"})
    def _send(self, status, payload):
        raw = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)
    def log_message(self, fmt, *args):
        return
def safe(root, relative):
    relative = relative.lstrip("/")
    path = os.path.normpath(os.path.join(root, relative))
    if path != root and not path.startswith(root + os.sep):
        raise SystemExit("invalid_path")
    return path
ThreadingHTTPServer(("0.0.0.0", 8788), Handler).serve_forever()
PY
cat > /etc/systemd/system/agentsky-guest.service << 'UNIT'
[Service]
ExecStart=/usr/bin/python3 /usr/local/bin/agentsky-guest.py
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now agentsky-guest.service
`;

interface CloudInstance {
  status?: string;
  networkInterfaces?: Array<{ accessConfigs?: Array<{ natIP?: string }> }>;
}

/**
 * Compute Engine adapter. Credentials come from `GCP_ACCESS_TOKEN` or a service-account
 * file in `GOOGLE_APPLICATION_CREDENTIALS`. Nothing secret is stored in source.
 */
export class GcpComputeProvider implements ComputeProvider {
  readonly id = "gcp";
  private guestToken: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly config: GcpConfig, private readonly deps: GcpDeps = {}) {
    this.guestToken = config.guestToken || randomBytes(24).toString("hex");
    this.fetchImpl = deps.fetch ?? fetch;
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async ensureRunning(machineKey: string): Promise<MachineStatus> {
    const name = machineName(machineKey);
    let instance = await this.getInstance(name);
    if (!instance) {
      await this.request("POST", `/instances`, gcpInstanceBody(this.config, name, this.guestToken));
      instance = await this.waitFor(name, ["RUNNING", "STAGING", "PROVISIONING"]);
    }
    if (instance.status === "TERMINATED" || instance.status === "STOPPED" || instance.status === "SUSPENDED") {
      await this.request("POST", `/instances/${name}/start`);
      instance = await this.waitFor(name, ["RUNNING"]);
    }
    if (instance.status !== "RUNNING") instance = await this.waitFor(name, ["RUNNING"]);
    return { machineKey, state: "running", persistent: true };
  }

  async stop(machineKey: string): Promise<MachineStatus> {
    const name = machineName(machineKey);
    const instance = await this.getInstance(name);
    if (!instance) return { machineKey, state: "absent", persistent: true };
    if (instance.status !== "TERMINATED" && instance.status !== "STOPPED") await this.request("POST", `/instances/${name}/stop`);
    return { machineKey, state: "stopped", persistent: true };
  }

  async destroy(machineKey: string): Promise<void> {
    const name = machineName(machineKey);
    const instance = await this.getInstance(name);
    if (instance) await this.request("DELETE", `/instances/${name}`);
    await this.request("DELETE", `/disks/${name}`);
  }

  async exec(machineKey: string, request: GuestExec): Promise<ToolExecResult> {
    const answer = await this.guest(machineKey, "/v1/exec", {
      agentId: request.agentId,
      sessionId: request.sessionId,
      namespace: request.namespace,
      display: request.display,
      cwd: request.cwd,
      command: request.command,
      timeoutMs: request.timeoutMs,
      cpuShares: request.cpuShares,
      memoryMb: request.memoryMb,
    }) as ToolExecResult;
    return { exitCode: answer.exitCode ?? 1, stdout: answer.stdout ?? "", stderr: answer.stderr ?? "", timedOut: answer.timedOut === true };
  }

  async writeFile(machineKey: string, relativePath: string, content: string): Promise<void> {
    await this.guest(machineKey, "/v1/write", { path: relativePath, content });
  }

  async readFile(machineKey: string, relativePath: string): Promise<string | null> {
    const answer = await this.guest(machineKey, "/v1/read", { path: relativePath }) as { content: string | null };
    return answer.content ?? null;
  }

  async listDir(machineKey: string, relativePath: string): Promise<string[]> {
    const answer = await this.guest(machineKey, "/v1/list", { path: relativePath || "." }) as { names?: string[] };
    return answer.names ?? [];
  }

  async browser(machineKey: string, request: { agentId: string; display: string; profilePath: string; url?: string }): Promise<{ display: string; url: string | null }> {
    const answer = await this.guest(machineKey, "/v1/browser", request) as { display: string; url: string | null };
    return { display: answer.display ?? request.display, url: answer.url ?? null };
  }

  exportState(): unknown {
    return { guestToken: this.guestToken, project: this.config.project, zone: this.config.zone };
  }

  importState(state: unknown): void {
    if (!state || typeof state !== "object") return;
    const token = (state as { guestToken?: string }).guestToken;
    if (token) this.guestToken = token;
  }

  private async guest(machineKey: string, path: string, body: unknown): Promise<unknown> {
    await this.ensureRunning(machineKey);
    const base = this.deps.guestUrl?.(machineKey) ?? await this.publicBase(machineKey);
    if (!base) throw new Error("guest_unreachable");
    const response = await this.fetchImpl(`${base}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.guestToken}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`guest_${response.status}`);
    return response.json();
  }

  private async publicBase(machineKey: string): Promise<string | null> {
    const instance = await this.getInstance(machineName(machineKey));
    const ip = instance?.networkInterfaces?.[0]?.accessConfigs?.[0]?.natIP;
    return ip ? `http://${ip}:${this.config.guestPort}` : null;
  }

  private async getInstance(name: string): Promise<CloudInstance | null> {
    const response = await this.request("GET", `/instances/${name}`, undefined, true);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`gcp_${response.status}`);
    return response.json() as Promise<CloudInstance>;
  }

  private async waitFor(name: string, wanted: string[]): Promise<CloudInstance> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const instance = await this.getInstance(name);
      if (instance?.status && wanted.includes(instance.status)) return instance;
      await this.sleep(attempt === 0 ? 0 : 1_000);
    }
    throw new Error("gcp_instance_not_ready");
  }

  private async request(method: string, path: string, body?: unknown, allowMissing = false): Promise<Response> {
    const token = await this.token();
    const url = `https://compute.googleapis.com/compute/v1/projects/${this.config.project}/zones/${this.config.zone}${path}`;
    const response = await this.fetchImpl(url, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok && !(allowMissing && response.status === 404)) {
      if (method !== "GET") throw new Error(`gcp_${response.status}`);
    }
    return response;
  }

  private async token(): Promise<string> {
    if (this.deps.getToken) return this.deps.getToken();
    if (this.config.accessToken) return this.config.accessToken;
    if (!this.config.credentialsPath) throw new Error("gcp_credentials_missing");
    const parsed = JSON.parse(readFileSync(this.config.credentialsPath, "utf8")) as ServiceAccount;
    return mintGoogleToken(parsed, this.fetchImpl);
  }
}

export function gcpConfigFromEnv(env: Record<string, string | undefined>): GcpConfig | null {
  const project = env.GCP_PROJECT || env.GOOGLE_CLOUD_PROJECT;
  if (!project) return null;
  return {
    project,
    zone: env.GCP_ZONE || "us-central1-a",
    machineType: env.GCP_MACHINE_TYPE || "e2-standard-4",
    network: env.GCP_NETWORK || "default",
    subnetwork: env.GCP_SUBNETWORK,
    serviceAccountEmail: env.GCP_SERVICE_ACCOUNT,
    sourceImage: env.GCP_SOURCE_IMAGE || "projects/debian-cloud/global/images/family/debian-12",
    diskSizeGb: numberOr(env.GCP_DISK_SIZE_GB, 50),
    guestPort: numberOr(env.AGENTSKY_GUEST_PORT, 8788),
    guestToken: env.AGENTSKY_GUEST_TOKEN || "",
    accessToken: env.GCP_ACCESS_TOKEN,
    credentialsPath: env.GOOGLE_APPLICATION_CREDENTIALS,
    tags: ["agentsky-vm"],
  };
}

export async function mintGoogleToken(account: ServiceAccount, fetchImpl: typeof fetch, now = Date.now()): Promise<string> {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/compute",
    aud: "https://oauth2.googleapis.com/token",
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + 3600,
  }));
  const unsigned = `${header}.${claim}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const assertion = `${unsigned}.${base64url(signer.sign(account.private_key))}`;
  const response = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!response.ok) throw new Error(`gcp_token_${response.status}`);
  const json = await response.json() as { access_token?: string };
  if (!json.access_token) throw new Error("gcp_token_missing");
  return json.access_token;
}

function base64url(value: string | Buffer): string {
  const buffer = typeof value === "string" ? Buffer.from(value) : value;
  return buffer.toString("base64url");
}

function numberOr(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
