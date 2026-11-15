"use client";
import { useCallback, useEffect, useState } from "react";
import { writeAppearanceCookie } from "./appearance-sync";

export function useRailCollapsed(initial = false, storageKey = "workspace:rail:collapsed", cookieName = "workspace_rail_collapsed"): [boolean, React.Dispatch<React.SetStateAction<boolean>>] {
  const [collapsed, setState] = useState(initial);
  useEffect(() => {
    try {
      const cookie = document.cookie.split("; ").find((entry) => entry.startsWith(`${cookieName}=`))?.split("=")[1];
      setState(cookie !== undefined ? cookie === "1" : localStorage.getItem(storageKey) === "1");
    } catch { /* Keep the server-read preference. */ }
  }, [storageKey, cookieName]);
  const setCollapsed = useCallback((next: boolean | ((previous: boolean) => boolean)) => {
    setState((previous) => {
      const value = typeof next === "function" ? next(previous) : next;
      try { localStorage.setItem(storageKey, value ? "1" : "0"); } catch { /* Cookies still carry the preference. */ }
      writeAppearanceCookie(cookieName, value ? "1" : "0");
      return value;
    });
  }, [storageKey, cookieName]);
  return [collapsed, setCollapsed];
}
export function useRailCollapsedWithShortcut(initial = false, storageKey = "workspace:rail:collapsed", cookieName = "workspace_rail_collapsed"): [boolean, () => void] {
  const [collapsed, setCollapsed] = useRailCollapsed(initial, storageKey, cookieName);
  const toggle = useCallback(() => setCollapsed((value) => !value), [setCollapsed]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const mac = navigator.platform.startsWith("Mac") || navigator.userAgent.includes("Mac");
      if (event.key !== "[" || !event.altKey || event.shiftKey || (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey)) return;
      event.preventDefault(); toggle();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [toggle]);
  return [collapsed, toggle];
}
