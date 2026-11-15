// `sky site deploy <name> <dir>`: send a built frontend (a fork of the web starter, a vibe-coded app; a static site or
// a single-page app) to the workspace's app site with the key `sky` is signed in with. The site keeps its address;
// the app signs people in as an app it registered (POST /v1/oauth_clients, client_type "public"), never with a key.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { api } from "./api.js";

/** Never part of a build's output; everything else under the directory is sent as it is. */
const SKIPPED = new Set([".git", "node_modules", ".DS_Store", ".env", ".env.local"]);

export type DeployedSite = { name: string; url: string; kind: string; app_origin?: string | null; deploy?: { id: string; file_count: number; bytes: number } | null };

/** Every file under `dir` as the deploy carries it: its path in the build and its bytes, base64. Symlinks are skipped. */
export function deployFiles(dir: string): { path: string; content_base64: string }[] {
  const files: { path: string; content_base64: string }[] = [];
  const walk = (path: string) => {
    for (const name of readdirSync(path).sort()) {
      if (SKIPPED.has(name)) continue;
      const child = join(path, name);
      const stat = lstatSync(child);
      if (stat.isDirectory()) walk(child);
      else if (stat.isFile()) files.push({ path: relative(dir, child).split(sep).join("/"), content_base64: readFileSync(child).toString("base64") });
    }
  };
  walk(dir);
  return files;
}

/** Deploy `dir` to the app site `name`; the answer is the site with its stable address and the new deploy. */
export async function deploy(name: string, dir: string, opts: { entry?: string; spa?: boolean } = {}): Promise<DeployedSite> {
  const files = deployFiles(dir);
  if (!files.length) throw new Error(`${dir} holds no files to deploy`);
  return api<DeployedSite>("POST", `/sites/${encodeURIComponent(name)}/deploys`, { files, ...(opts.entry ? { entry: opts.entry } : {}), ...(opts.spa === false ? { spa: false } : {}) });
}
