export type PictureOptions = {
  /** Expands presentation only on the export clone, never on the live card. */
  prepareClone?: (clone: HTMLElement) => void;
};

const familyName = (value: string) => value.trim().replace(/^['"]|['"]$/g, "").toLowerCase();

async function resourceReady<T>(pending: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([pending, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), 30_000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not embed an image resource."));
    reader.readAsDataURL(blob);
  });
}

async function embeddedFontCss(document: Document, families: Set<string>): Promise<string> {
  const used = new Set([...families].map(familyName));
  for (const font of document.fonts) {
    if (used.has(familyName(font.family)) && font.status === "error") {
      throw new Error(`Could not load the font ${font.family}.`);
    }
  }
  const faces: { css: string; base: string }[] = [];
  const visited = new Set<CSSStyleSheet>();
  const rules = (list: CSSRuleList, base: string) => {
    for (const rule of list) {
      if (rule.type === 5) {
        const face = rule as CSSFontFaceRule;
        if (used.has(familyName(face.style.getPropertyValue("font-family")))) {
          faces.push({ css: face.cssText, base });
        }
      } else if (rule.type === 3) {
        const imported = (rule as CSSImportRule).styleSheet;
        if (!imported) throw new Error("Could not read the fonts required for this image.");
        sheet(imported);
      } else if ("cssRules" in rule) {
        rules((rule as CSSGroupingRule).cssRules, base);
      }
    }
  };
  const sheet = (value: CSSStyleSheet) => {
    if (visited.has(value) || value.disabled) return;
    visited.add(value);
    try {
      rules(value.cssRules, value.href ?? document.baseURI);
    } catch {
      throw new Error("Could not read the fonts required for this image.");
    }
  };
  [...document.styleSheets, ...document.adoptedStyleSheets].forEach(sheet);
  const resources = new Map<string, Promise<string>>();
  return (await Promise.all(faces.map(async ({ css, base }) => {
    const matches = [...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/g)];
    for (const match of matches) {
      const url = new URL(match[1] ?? match[2] ?? match[3], base).href;
      if (url.startsWith("data:")) continue;
      let resource = resources.get(url);
      if (!resource) {
        resource = fetch(url, { signal: AbortSignal.timeout(30_000) }).then(async (response) => {
          if (!response.ok) throw new Error("Could not read a font required for this image.");
          return dataUrl(await response.blob());
        }).catch(() => { throw new Error("Could not read a font required for this image."); });
        resources.set(url, resource);
      }
      css = css.replace(match[0], `url("${await resource}")`);
    }
    return css;
  }))).join("\n") || " ";
}

class CompleteStyles extends Map<string, Map<string, string>> {
  override has() { return true; }
  override get() { return new Map<string, string>(); }
}

/** Captures a complete, resource-verified PNG without changing the live card. */
export async function pictureOf(card: HTMLElement, options: PictureOptions = {}): Promise<Blob> {
  const document = card.ownerDocument;
  const window = document.defaultView;
  if (!window || !card.isConnected) throw new Error("The image is no longer available.");
  await resourceReady(document.fonts.ready, "Fonts are taking too long to load.");
  await resourceReady(Promise.all([...card.querySelectorAll("img")].map(async (image) => {
    try {
      await image.decode();
      if (!image.naturalWidth) throw new Error();
    } catch {
      throw new Error("Could not load a logo required for this image.");
    }
  })), "Images are taking too long to load.");
  if (!card.isConnected) throw new Error("The image is no longer available.");
  const { createContext, domToBlob, destroyContext } = await import("modern-screenshot");
  const warnings: unknown[][] = [];
  let resourceFailed = false;
  const scale = 2;
  const context = await createContext(card, {
    scale,
    type: "image/png",
    backgroundColor: window.getComputedStyle(card).backgroundColor,
    font: { cssText: " " },
    fetch: { placeholderImage: () => {
      resourceFailed = true;
      return "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    } },
  });
  context.defaultComputedStyles = new CompleteStyles();
  context.log.warn = (...args: unknown[]) => { warnings.push(args); };
  context.onCloneNode = async (node) => {
    if (!(node instanceof window.HTMLElement)) throw new Error("This image cannot be exported.");
    const clone = node as HTMLElement;
    const host = document.createElement("div");
    host.inert = true;
    host.setAttribute("aria-hidden", "true");
    Object.assign(host.style, { position: "fixed", left: "-100000px", top: "0", pointerEvents: "none" });
    const original = card.getBoundingClientRect();
    Object.assign(clone.style, {
      width: "max-content", minWidth: `${Math.ceil(Math.max(original.width, card.scrollWidth))}px`,
      height: "auto", minHeight: "0", maxWidth: "none", maxHeight: "none", overflow: "visible",
    });
    options.prepareClone?.(clone);
    try {
      host.append(clone);
      document.body.append(host);
      clone.getBoundingClientRect();
      await resourceReady(document.fonts.ready, "Fonts are taking too long to load.");
      const bounds = clone.getBoundingClientRect();
      const style = window.getComputedStyle(clone);
      const horizontalBorder = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      const verticalBorder = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
      context.width = Math.ceil(Math.max(bounds.width, clone.scrollWidth + horizontalBorder));
      context.height = Math.ceil(Math.max(bounds.height, clone.scrollHeight + verticalBorder));
      if (!(context.width > 0 && context.height > 0) || context.width * scale > 16384
        || context.height * scale > 16384 || context.width * context.height * scale ** 2 > 64_000_000) {
        throw new Error("This image is too large to export completely.");
      }
      clone.style.width = `${context.width}px`;
      clone.style.height = `${context.height}px`;
    } finally {
      clone.remove();
      host.remove();
    }
    context.font = { cssText: await embeddedFontCss(document, new Set(context.fontFamilies.keys())) };
  };
  try {
    const blob = await domToBlob(context);
    if (resourceFailed || warnings.length) throw new Error("Could not embed every resource required for this image.");
    const header = new DataView(await blob.slice(0, 24).arrayBuffer());
    if (blob.type !== "image/png" || header.byteLength < 24 || header.getUint32(0) !== 0x89504e47
      || header.getUint32(16) !== context.width * scale || header.getUint32(20) !== context.height * scale) {
      throw new Error("The complete image could not be exported.");
    }
    return blob;
  } finally {
    destroyContext(context);
  }
}
