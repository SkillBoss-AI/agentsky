"use client";

import { useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import { AccentPicker } from "./accent-picker";
import { THEME_COOKIE, writeAppearanceCookie } from "./appearance-sync";
import { FilterSegmented } from "./filter-controls";

const OPTIONS = [
  { value: "system", label: "System", icon: <Monitor className="size-3.5" aria-hidden="true" /> },
  { value: "light", label: "Light", icon: <Sun className="size-3.5" aria-hidden="true" /> },
  { value: "dark", label: "Dark", icon: <Moon className="size-3.5" aria-hidden="true" /> },
];

function useMounted() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

/** The compact theme control (System / Light / Dark), small enough for a page
 *  header. The choice is written to the domain cookie, so the other apps on
 *  the domain follow. */
export function ThemePicker({ translate = (english) => english }: { translate?: (english: string) => string }) {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  return (
    <FilterSegmented
      aria-label={translate("Appearance")}
      value={mounted ? (theme ?? "system") : ""}
      onChange={(value) => {
        setTheme(value);
        writeAppearanceCookie(THEME_COOKIE, value);
      }}
      options={OPTIONS.map((option) => ({ ...option, label: translate(option.label) }))}
    />
  );
}

/** The full Appearance control Settings › General draws on every app: the
 *  theme plus the accent swatches. */
export function AppearancePicker({ translate }: { translate?: (english: string, values?: Readonly<Record<string, string | number>>) => string }) {
  return (
    <div className="space-y-4">
      <ThemePicker translate={translate} />
      <AccentPicker translate={translate} />
    </div>
  );
}
