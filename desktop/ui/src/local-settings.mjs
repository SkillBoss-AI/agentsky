import { useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";

const valid = {
  macOnlyMode: value => typeof value === "boolean",
  cloudWhenNeeded: value => typeof value === "boolean",
  accent: value => value === null || (typeof value === "string" && /^[a-z]{2,24}$/.test(value)),
  appearance: value => ["system", "light", "dark"].includes(value),
  executionMode: value => value === "sandbox" || value === "shared" || value === "dedicated-vm",
  agentHarness: value => typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,40}$/.test(value),
};
const values = new Map();
const revisions = new Map();
const subscribers = new Set();
let stop;

/** Publishes a confirmed local preference without writing it back to the shell. */
export function publishLocalSetting(key, value) {
  if (!Object.hasOwn(valid, key) || !valid[key](value)) return;
  revisions.set(key, (revisions.get(key) ?? 0) + 1);
  values.set(key, value);
  for (const subscriber of subscribers) if (subscriber.key === key) subscriber.update(value);
}

/** Saves through the existing owner; an earlier receipt cannot replace a newer notification. */
export async function saveLocalSetting(key, write, payload) {
  revisions.set(key, (revisions.get(key) ?? 0) + 1);
  const revision = revisions.get(key);
  const value = await write(payload);
  if (revision === revisions.get(key)) publishLocalSetting(key, value);
  return value;
}

function listen() {
  const off = [];
  try {
    off.push(bridge.on("settings:changed", patch => {
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) return;
      for (const key of Object.keys(valid)) if (Object.hasOwn(patch, key)) publishLocalSetting(key, patch[key]);
    }));
  } catch {}
  off.push(bridge.on("auth:changed", () => {
    for (const key of Object.keys(valid)) revisions.set(key, (revisions.get(key) ?? 0) + 1);
    for (const subscriber of subscribers) subscriber.read();
  }));
  return () => off.forEach(unsubscribe => unsubscribe());
}

/** Reads and follows this Mac's existing preference owner across every mounted surface. */
export function useLocalSetting(key, initial = null, readFailure) {
  const [value, update] = useState(values.has(key) ? values.get(key) : initial);
  useEffect(() => {
    let active = true;
    const read = () => {
      const revision = revisions.get(key);
      Promise.resolve().then(() => bridge.settings[key]()).then(next => {
        if (active && revision === revisions.get(key)) publishLocalSetting(key, next);
      }, () => {
        if (active && revision === revisions.get(key) && !values.has(key)) publishLocalSetting(key, readFailure);
      });
    };
    const subscriber = { key, update, read };
    subscribers.add(subscriber);
    if (!stop) stop = listen();
    if (values.has(key)) update(values.get(key));
    read();
    return () => {
      active = false;
      subscribers.delete(subscriber);
      if (subscribers.size === 0) { stop?.(); stop = undefined; }
    };
  }, [key, readFailure]);
  return value;
}
