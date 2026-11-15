"use strict";

// SQLCipher, which the helper's WeChat reader opens WeChat's encrypted
// databases with: fetched as source at a pinned version, checked against its
// hash, built with Apple's CommonCrypto (no OpenSSL) as one universal dylib,
// and kept at native/sqlcipher/libsqlcipher.dylib. electron-builder ships it
// beside the helper and signs it with the app's identity, so the helper's
// hardened runtime loads it without disabling library validation.

const { createHash } = require("node:crypto");
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const VERSION = "4.6.1";
const SHA256 = "d8f9afcbc2f4b55e316ca4ada4425daf3d0b4aab25f45e11a802ae422b9f53a3";
const OUT = path.join(__dirname, "..", "native", "sqlcipher");
const DYLIB = path.join(OUT, "libsqlcipher.dylib");
const FLAGS = ["-O2", "-DSQLITE_HAS_CODEC", "-DSQLCIPHER_CRYPTO_CC", "-DSQLITE_TEMP_STORE=2", "-DSQLITE_THREADSAFE=1", "-DSQLITE_OMIT_LOAD_EXTENSION"];
const FRAMEWORKS = ["-framework", "Security", "-framework", "CoreFoundation"];

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: ["ignore", "ignore", "inherit"] });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}`);
}

function current() {
  const stamp = path.join(OUT, "VERSION");
  return existsSync(DYLIB) && existsSync(stamp) && readFileSync(stamp, "utf8").trim() === VERSION;
}

/** Fetches, verifies and builds the universal SQLCipher dylib; does nothing when this version is already built. */
async function buildSqlcipher() {
  if (process.platform !== "darwin") throw new Error("SQLCipher for the helper can only be built on macOS.");
  if (current()) return DYLIB;
  const url = `https://github.com/sqlcipher/sqlcipher/archive/refs/tags/v${VERSION}.tar.gz`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not fetch ${url} (${response.status}).`);
  const tarball = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(tarball).digest("hex") !== SHA256) throw new Error(`SQLCipher ${VERSION} did not match its hash.`);
  const scratch = mkdtempSync(path.join(os.tmpdir(), "agentsky-sqlcipher-"));
  try {
    writeFileSync(path.join(scratch, "source.tgz"), tarball);
    run("tar", ["-xzf", "source.tgz"], scratch);
    const source = path.join(scratch, `sqlcipher-${VERSION}`);
    run("./configure", ["--with-crypto-lib=commoncrypto", "--enable-tempstore=yes", `CFLAGS=${FLAGS.slice(1, 4).join(" ")}`, `LDFLAGS=${FRAMEWORKS.join(" ")}`], source);
    run("make", ["sqlite3.c"], source);
    const built = path.join(scratch, "libsqlcipher.dylib");
    run("cc", [...FLAGS, "-arch", "arm64", "-arch", "x86_64", "-mmacosx-version-min=13.0", "-dynamiclib",
      "-install_name", "@rpath/libsqlcipher.dylib", "-o", built, "sqlite3.c", ...FRAMEWORKS], source);
    for (const arch of ["arm64", "x86_64"]) run("lipo", [built, "-verify_arch", arch]);
    rmSync(OUT, { recursive: true, force: true });
    mkdirSync(OUT, { recursive: true });
    copyFileSync(built, DYLIB);
    writeFileSync(path.join(OUT, "VERSION"), `${VERSION}\n`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return DYLIB;
}

if (require.main === module) {
  buildSqlcipher().then((file) => console.log(file), (error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { VERSION, DYLIB, buildSqlcipher };
