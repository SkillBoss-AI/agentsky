"use strict";

// sherpa-onnx's native addon, which runs the local speech models, for each Mac
// architecture: fetched from npm at a pinned version, checked against the
// registry's integrity hash, and kept under native/speech-runtime/<arch>/ with
// only the files it loads. electron-builder ships the one matching each build.

const { createHash } = require("node:crypto");
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const VERSION = "1.12.37";
const PACKAGES = {
  arm64: "sha512-zpqbH+2TI6dvg7mxGm30Mnv17aJL3ZfRGshMiBK85dHBfhzqMbKUHNXCzsHhiKBQTzti6JqG1YoRbYrJwvdUjA==",
  x64: "sha512-2mB1BhEJJLG8Ow/YGAe7c3AL5fSkk9qDk3wmZRsfDW+Gno5eBaUusXseDI0ltjh2mZcW74l9F19ez4CyhwqNQQ==",
};
const FILES = ["sherpa-onnx.node", "libsherpa-onnx-c-api.dylib", "libonnxruntime.1.23.2.dylib"];
const ROOT = path.join(__dirname, "..", "native", "speech-runtime");

async function fetchRuntime(arch) {
  const out = path.join(ROOT, arch);
  const stamp = path.join(out, "VERSION");
  if (FILES.every((name) => existsSync(path.join(out, name))) && existsSync(stamp)) return out;
  const url = `https://registry.npmjs.org/sherpa-onnx-darwin-${arch}/-/sherpa-onnx-darwin-${arch}-${VERSION}.tgz`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not fetch ${url} (${response.status}).`);
  const tarball = Buffer.from(await response.arrayBuffer());
  const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
  if (integrity !== PACKAGES[arch]) throw new Error(`sherpa-onnx-darwin-${arch}@${VERSION} did not match its integrity hash.`);
  const scratch = mkdtempSync(path.join(os.tmpdir(), "agentsky-speech-runtime-"));
  try {
    writeFileSync(path.join(scratch, "package.tgz"), tarball);
    const untar = spawnSync("tar", ["-xzf", "package.tgz"], { cwd: scratch, stdio: "inherit" });
    if (untar.status !== 0) throw new Error("Could not unpack the speech runtime.");
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    for (const name of FILES) copyFileSync(path.join(scratch, "package", name), path.join(out, name));
    writeFileSync(stamp, `${VERSION}\n`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return out;
}

async function fetchAll() {
  for (const arch of Object.keys(PACKAGES)) await fetchRuntime(arch);
}

if (require.main === module) {
  fetchAll().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { VERSION, fetchRuntime, fetchAll };
