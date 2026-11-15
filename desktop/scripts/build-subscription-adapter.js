"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

if (process.platform !== "darwin") throw new Error("Build the Mac subscription adapter on macOS");
const root = path.join(__dirname, "..");
const { revision, repository } = require("../resources/subscription-adapter-source.json");
if (!revision) throw new Error("The subscription executor has no pinned revision");
const build = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-subscription-build-"));
try {
  execFileSync("git", ["clone", "--filter=blob:none", "--no-checkout", repository, build], { stdio: "inherit" });
  execFileSync("git", ["checkout", "--detach", revision], { cwd: build, stdio: "inherit" });
  const license = fs.readFileSync(path.join(build, "LICENSE"), "utf8");
  if (license !== fs.readFileSync(path.join(root, "resources/subscription-adapter-LICENSE"), "utf8")) throw new Error("The subscription executor license changed");
  fs.mkdirSync(path.join(root, "native/subscription-adapter"), { recursive: true });
  fs.writeFileSync(path.join(root, "native/subscription-adapter/LICENSE"), license);
  for (const arch of ["arm64", "x64"]) {
    const directory = path.join(root, "native/subscription-adapter", arch);
    fs.mkdirSync(directory, { recursive: true });
    execFileSync("go", ["build", "-trimpath", "-ldflags", "-s -w", "-o", path.join(directory, "CLIProxyAPI"), "./cmd/server"], {
      cwd: build, stdio: "inherit", env: { ...process.env, CGO_ENABLED: "1", GOOS: "darwin", GOARCH: arch === "x64" ? "amd64" : "arm64", CC: "clang", MACOSX_DEPLOYMENT_TARGET: "13.0", CGO_CFLAGS: `-arch ${arch === "x64" ? "x86_64" : "arm64"} -mmacosx-version-min=13.0`, CGO_LDFLAGS: `-arch ${arch === "x64" ? "x86_64" : "arm64"} -mmacosx-version-min=13.0` },
    });
  }
} finally { fs.rmSync(build, { recursive: true, force: true }); }
