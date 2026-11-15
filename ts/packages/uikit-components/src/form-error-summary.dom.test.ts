// @vitest-environment happy-dom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { FormErrorSummary, type FormFieldError } from "./form-error-summary";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ""; });

const ERRORS: FormFieldError[] = [
  { field: "minute", label: "Minute past the hour", message: "Enter a minute from 0 to 59." },
  { field: "budget", label: "Run budget (USD)", message: "Enter a USD amount with at most two decimal places." },
];

function render(props: Parameters<typeof FormErrorSummary>[0]) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const draw = (next: Parameters<typeof FormErrorSummary>[0]) => act(() => root!.render(createElement(Fragment, null,
    createElement(FormErrorSummary, next),
    createElement("input", { id: "minute" }),
    createElement("input", { id: "budget" }),
  )));
  draw(props);
  return { host, draw };
}

it("draws nothing while no field is in error", () => {
  const { host } = render({ errors: [], attempt: 0 });
  expect(host.querySelector("[data-form-error-summary]")).toBeNull();
});

it("says how many fields need a fix and lists each as a link to its field, as one alert", () => {
  const { host } = render({ errors: ERRORS, attempt: 0 });
  const summary = host.querySelector<HTMLElement>("[data-form-error-summary]")!;
  expect(summary.getAttribute("role")).toBe("alert");
  expect(summary.querySelector("p")?.textContent).toBe("2 fields need a fix");
  const links = [...summary.querySelectorAll<HTMLAnchorElement>("a")];
  expect(links.map((link) => [link.getAttribute("href"), link.textContent])).toEqual([
    ["#minute", "Minute past the hour: Enter a minute from 0 to 59."],
    ["#budget", "Run budget (USD): Enter a USD amount with at most two decimal places."],
  ]);
  act(() => links[1]!.click());
  expect(document.activeElement?.id).toBe("budget");
});

it("takes the keyboard on each failed submit, not when a field is fixed", () => {
  const { host, draw } = render({ errors: ERRORS, attempt: 1 });
  const summary = host.querySelector<HTMLElement>("[data-form-error-summary]")!;
  expect(document.activeElement).toBe(summary);
  (document.getElementById("minute") as HTMLInputElement).focus();
  draw({ errors: ERRORS.slice(1), attempt: 1 });
  expect(document.activeElement?.id).toBe("minute");
  expect(host.querySelector("[data-form-error-summary] p")?.textContent).toBe("1 field needs a fix");
  draw({ errors: ERRORS.slice(1), attempt: 2 });
  expect(document.activeElement).toBe(host.querySelector("[data-form-error-summary]"));
});

it("asks the form to show a field that is out of view, in the reader's words", () => {
  const onFocusField = vi.fn();
  const t = (english: string, values?: Record<string, string | number>) => english === "{label}: {message}" ? `${values!.label}：${values!.message}` : english === "{count} fields need a fix" ? `有 ${values!.count} 项需要修改` : english;
  const { host } = render({ errors: ERRORS, attempt: 0, onFocusField, t });
  expect(host.querySelector("[data-form-error-summary] p")?.textContent).toBe("有 2 项需要修改");
  const link = host.querySelector<HTMLAnchorElement>("[data-form-error-field='minute']")!;
  expect(link.textContent).toBe("Minute past the hour：Enter a minute from 0 to 59.");
  act(() => link.click());
  expect(onFocusField).toHaveBeenCalledWith("minute");
});
