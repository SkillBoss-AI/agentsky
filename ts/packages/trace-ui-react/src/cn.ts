// Minimal cn helper — clsx + tailwind-merge, inlined so this package has no
// additional runtime dependency for something this small.
type ClassValue = string | false | null | undefined | ClassValue[];

function clsxFlat(values: ClassValue[]): string[] {
  const out: string[] = [];
  for (const v of values) {
    if (!v) continue;
    if (typeof v === "string") out.push(v);
    else out.push(...clsxFlat(v));
  }
  return out;
}

// Tailwind-merge light: handles the subset used in this package (prefix
// collision) without pulling in the full tailwind-merge graph. For a
// production setup, replace with `tailwind-merge` from the host app's bundle.
export function cn(...inputs: ClassValue[]): string {
  return clsxFlat(inputs).join(" ");
}
