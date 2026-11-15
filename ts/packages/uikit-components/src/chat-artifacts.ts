/**
 * What a conversation shows of the results its turns saved: the strip of chips under each turn that produced some, and
 * the file paths in an agent's reply that open one of them. The web and the Mac both draw from it. No imports:
 * desktop/ui/scripts/sync-web-chat-artifacts.js copies this file to the Mac.
 */

/** One result a chat saved, at the version it serves today, as both apps list a chat's results. */
export type ChatArtifact = {
  artifactId: string;
  name: string;
  version: number;
  format: "site" | "file";
  mediaType: string;
  publishedAt: string;
  /** The saved version's size, when the list carries it. */
  sizeBytes?: number;
};

/** A size in the units a person reads: 900 B, 12 KB, 3.4 MB. Empty for no size. */
export function formatResultBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** What kind of thing a result is, in one or two English words, as a Result card's second line names it. */
export function resultKindLabel({ format, mediaType, name }: Pick<ChatArtifact, "format" | "mediaType" | "name">): string {
  const type = String(mediaType ?? "").split(";", 1)[0].trim().toLowerCase();
  const ending = /\.([a-z0-9]+)$/i.exec(name ?? "")?.[1]?.toLowerCase() ?? "";
  if (format === "site" || type === "text/html") return "Site";
  if (type === "text/markdown" || ending === "md") return "Markdown";
  if (type === "application/pdf") return "PDF";
  if (type.includes("wordprocessingml")) return "Word document";
  if (type.includes("presentationml") || ending === "pptx") return "Presentation";
  if (type.includes("spreadsheetml") || ["csv", "tsv", "xlsx"].includes(ending) || type === "text/csv") return "Spreadsheet";
  if (type.startsWith("image/")) return "Image";
  if (type.startsWith("video/")) return "Video";
  if (type.startsWith("audio/")) return "Audio";
  return type === "text/plain" ? "Text" : "File";
}

/**
 * The muted second line of a result's card: its kind, then its size when known ("Markdown · 12 KB"). `translate`
 * puts the kind in the reader's language. A linked Library result, which carries neither, reads "Result".
 */
export function resultCardMeta(item: StripItem, translate: (english: string) => string = (english) => english): string {
  if (item.source !== "saved") return translate("Result");
  return [translate(resultKindLabel(item.artifact)), formatResultBytes(item.artifact.sizeBytes)].filter(Boolean).join(" · ");
}

/** The kinds a chip tells apart; each has its own glyph. */
export type ArtifactChipKind = "image" | "video" | "audio" | "pdf" | "page" | "sheet" | "slides" | "document" | "code" | "file";

/** One chip of a turn's strip: the result's name, its kind, and whether it shows as a thumbnail rather than a glyph. */
export type ArtifactChip = {
  artifactId: string;
  version: number;
  name: string;
  kind: ArtifactChipKind;
  /** A glyph of the lucide set both apps draw. */
  icon: string;
  thumbnail: boolean;
};

const CHIP_ICONS: Record<ArtifactChipKind, string> = {
  image: "lucide-image",
  video: "lucide-video",
  audio: "lucide-audio-lines",
  pdf: "lucide-file-text",
  page: "lucide-globe",
  sheet: "lucide-file-spreadsheet",
  slides: "lucide-presentation",
  document: "lucide-file-text",
  code: "lucide-file-code",
  file: "lucide-file",
};

const KIND_BY_EXTENSION: Array<[RegExp, ArtifactChipKind]> = [
  [/\.(png|jpe?g|gif|webp|avif|svg)$/i, "image"],
  [/\.(mp4|mov|webm|m4v)$/i, "video"],
  [/\.(mp3|wav|m4a|ogg|flac)$/i, "audio"],
  [/\.pdf$/i, "pdf"],
  [/\.html?$/i, "page"],
  [/\.(xlsx?|xlsm|csv|tsv)$/i, "sheet"],
  [/\.(pptx?|key)$/i, "slides"],
  [/\.(md|markdown|txt|docx?|rtf)$/i, "document"],
  [/\.(ts|tsx|js|jsx|mjs|py|go|rs|rb|java|c|cc|cpp|h|swift|kt|sh|sql|json|ya?ml|toml|css)$/i, "code"],
];

/** What kind of result a saved file is, from its format, media type and name. */
export function artifactKind(artifact: Pick<ChatArtifact, "format" | "mediaType" | "name">): ArtifactChipKind {
  const type = String(artifact.mediaType ?? "").split(";", 1)[0].trim().toLowerCase();
  if (artifact.format === "site" || type === "text/html") return "page";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "application/pdf") return "pdf";
  if (type.includes("spreadsheetml") || type === "text/csv") return "sheet";
  if (type.includes("presentationml")) return "slides";
  if (type.includes("wordprocessingml") || type === "text/markdown") return "document";
  return KIND_BY_EXTENSION.find(([pattern]) => pattern.test(artifact.name ?? ""))?.[1] ?? "file";
}

/** A result as its chip: images show a thumbnail, everything else the glyph of its kind. */
export function artifactChip(artifact: ChatArtifact): ArtifactChip {
  const kind = artifactKind(artifact);
  return { artifactId: artifact.artifactId, version: artifact.version, name: artifact.name, kind, icon: CHIP_ICONS[kind], thumbnail: kind === "image" };
}

/**
 * Which turn produced each result: `turnStarts` holds when each turn began (the person's message), oldest first, null
 * for a turn with no time. A result belongs to the last turn that began at or before it was saved; one saved before
 * any turn, or with no time, belongs to none. Each turn's results come oldest first, one chip per result.
 */
export function turnArtifactStrips<T extends Pick<ChatArtifact, "artifactId" | "publishedAt">>(turnStarts: readonly (string | null | undefined)[], artifacts: readonly T[]): T[][] {
  const starts = turnStarts.map((start) => (start ? Date.parse(start) : Number.NaN));
  const strips: T[][] = starts.map(() => []);
  const seen = new Set<string>();
  const ordered = [...artifacts].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
  for (const artifact of [...ordered].reverse()) {
    if (seen.has(artifact.artifactId)) continue;
    seen.add(artifact.artifactId);
    const at = Date.parse(artifact.publishedAt);
    if (!Number.isFinite(at)) continue;
    let owner = -1;
    starts.forEach((start, index) => { if (Number.isFinite(start) && start <= at) owner = index; });
    if (owner >= 0) strips[owner].unshift(artifact);
  }
  return strips;
}

/** A chat's results newest first, each once. */
export function artifactsNewestFirst<T extends Pick<ChatArtifact, "artifactId" | "publishedAt">>(artifacts: readonly T[]): T[] {
  const seen = new Set<string>();
  return [...artifacts].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).filter((artifact) => {
    if (seen.has(artifact.artifactId)) return false;
    seen.add(artifact.artifactId);
    return true;
  });
}

/** A Library result a reply or a tool's result linked by its address, `<appBase>/library/results/<id>`, with the link's words when they name it. */
export type LinkedResult = { resultId: string; name: string | null };

/** The id of the Library result an address names, when it is the app's own results address under `appBase`; null otherwise. */
export function resultLinkId(href: unknown, appBase: string | null | undefined): string | null {
  if (typeof href !== "string" || typeof appBase !== "string" || !appBase) return null;
  let url: URL;
  let base: URL;
  try { url = new URL(href); base = new URL(appBase); } catch { return null; }
  if (url.origin !== base.origin) return null;
  const match = /^\/library\/results\/([A-Za-z0-9_-]{1,200})\/?$/.exec(url.pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

const RESULT_ADDRESS = /(?:\[([^\]\n]*)\]\()?(https?:\/\/[^\s<>()"'`\]]+)/g;

function textsOf(value: unknown, into: string[]): string[] {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) textsOf(item, into);
  else if (value && typeof value === "object") for (const item of Object.values(value)) textsOf(item, into);
  return into;
}

/**
 * The Library results linked in a turn's replies and tool results (`values`: strings, or a tool's result as it came),
 * in the order they first appear, each once. A Markdown link's words name the result unless they are an address.
 */
export function linkedResults(values: readonly unknown[], appBase: string | null | undefined): LinkedResult[] {
  if (!appBase) return [];
  const found = new Map<string, LinkedResult>();
  for (const text of textsOf(values, [])) {
    for (const match of text.matchAll(RESULT_ADDRESS)) {
      const resultId = resultLinkId(match[2].replace(/[.,;:!?]+$/, ""), appBase);
      if (!resultId) continue;
      const label = match[1]?.replace(/`/g, "").trim() || null;
      const name = label && !/^https?:\/\//.test(label) ? label : null;
      const known = found.get(resultId);
      if (!known) found.set(resultId, { resultId, name });
      else if (!known.name && name) known.name = name;
    }
  }
  return [...found.values()];
}

/** One chip of a turn's strip: a result the chat saved, or a Library result the turn linked. */
export type StripItem = (ArtifactChip & { source: "saved"; artifact: ChatArtifact }) | {
  source: "linked";
  resultId: string;
  name: string | null;
  kind: ArtifactChipKind;
  icon: string;
  thumbnail: false;
};

/**
 * A turn's strip: the results it saved, oldest first, then the Library results it linked that are not already among
 * them by name.
 */
export function stripItems(saved: readonly ChatArtifact[], linked: readonly LinkedResult[] = []): StripItem[] {
  const names = new Set(saved.map((artifact) => artifact.name.toLowerCase()));
  return [
    ...saved.map((artifact): StripItem => ({ ...artifactChip(artifact), source: "saved", artifact })),
    ...linked.filter((result) => !result.name || !names.has(result.name.toLowerCase())).map((result): StripItem => {
      const kind = result.name ? artifactKind({ format: "file", mediaType: "", name: result.name }) : "file";
      return { source: "linked", resultId: result.resultId, name: result.name, kind, icon: CHIP_ICONS[kind], thumbnail: false };
    }),
  ];
}

/** The fragment a linked file path's address starts with; the rest is the path, URI-encoded. */
export const FILE_LINK_PREFIX = "#agentsky-file=";

/** The path a link made by `linkFilePaths` names, or null for any other link. */
export function fileLinkPath(href: string | null | undefined): string | null {
  if (typeof href !== "string" || !href.startsWith(FILE_LINK_PREFIX)) return null;
  try {
    return decodeURIComponent(href.slice(FILE_LINK_PREFIX.length)) || null;
  } catch {
    return null;
  }
}

/** The file name at the end of a path: `report.html` for `/Users/me/out/report.html`. */
export function pathName(filePath: string): string {
  return filePath.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? filePath;
}

/** The result a path in a reply names: the newest one saved under the path's file name, or null. */
export function artifactForPath<T extends Pick<ChatArtifact, "name" | "publishedAt">>(filePath: string, artifacts: readonly T[]): T | null {
  const name = pathName(filePath).toLowerCase();
  if (!name) return null;
  let found: T | null = null;
  for (const artifact of artifacts) {
    if (artifact.name.toLowerCase() !== name) continue;
    if (!found || Date.parse(artifact.publishedAt) > Date.parse(found.publishedAt)) found = artifact;
  }
  return found;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const PATH_SOURCE = String.raw`(?:~\/|\.{1,2}\/|\/)?(?:[\w@+-][\w.@+-]*\/)*[\w@+-][\w.@+-]*\.[A-Za-z0-9]{1,8}`;
const WHOLE_PATH = new RegExp(String.raw`^${PATH_SOURCE}$`);
const PIECES = new RegExp([
  String.raw`(?<code>(\`+)(?<inner>[^\`\n]*?)\2(?!\`))`,
  String.raw`(?<link>!?\[[^\]\n]*\]\([^)\n]*\))`,
  String.raw`(?<angle><[^>\s]+>)`,
  String.raw`(?<url>\b[a-z][a-z0-9+.-]*:\/\/[^\s<>()]+|\bwww\.[^\s<>()]+)`,
  String.raw`(?<path>(?<![\w./~:@\\-])${PATH_SOURCE}(?![\w/]))`,
].join("|"), "gi");

function fileLink(label: string, filePath: string): string {
  return `[${label}](${FILE_LINK_PREFIX}${encodeURIComponent(filePath)})`;
}

function linkLine(text: string, known: (filePath: string) => boolean): string {
  return text.replace(PIECES, (whole, ...rest) => {
    const groups = rest.at(-1) as Record<string, string | undefined>;
    if (groups.path !== undefined) return known(groups.path) ? fileLink(groups.path, groups.path) : whole;
    if (groups.code !== undefined) {
      const inner = (groups.inner ?? "").trim();
      return inner && WHOLE_PATH.test(inner) && known(inner) ? fileLink(whole, inner) : whole;
    }
    return whole;
  });
}

/**
 * An agent's Markdown reply with each file path `known` accepts made a link whose address `fileLinkPath` reads back:
 * an absolute, home or workspace-relative path in the prose, or an inline code span that is nothing but such a path.
 * Paths inside fenced code blocks, inside other code spans, in links and in web addresses are left as they are.
 */
export function linkFilePaths(markdown: string, known: (filePath: string) => boolean): string {
  const lines = String(markdown ?? "").split("\n");
  let fence: string | null = null;
  return lines.map((line) => {
    const opened = FENCE.exec(line)?.[1];
    if (fence) {
      if (opened && opened[0] === fence[0] && opened.length >= fence.length && line.trim() === opened) fence = null;
      return line;
    }
    if (opened) {
      fence = opened;
      return line;
    }
    if (/^( {4}|\t)/.test(line)) return line;
    return linkLine(line, known);
  }).join("\n");
}
