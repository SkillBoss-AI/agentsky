"use client";

/**
 * DropZone — pure UI file-drop component for AgentSky.
 *
 * This is a UI-only port from tyny: all tyny-specific dependencies
 * (next-intl, @tyny/db Asset types, uploadFileDirect) have been removed.
 * Callers receive raw File objects via onFiles and handle upload themselves.
 */

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { Upload } from "lucide-react";
import { cn } from "./utils";

export interface DropZoneHandle {
  /** Open the OS file picker. */
  openPicker: () => void;
  /** Feed files into the zone programmatically. */
  addFiles: (files: File[]) => void;
}

export interface DropZoneProps extends Omit<HTMLAttributes<HTMLDivElement>, "onError" | "children" | "className" | "onDrop"> {
  accept?: string;
  multiple?: boolean;
  maxSizeMB?: number;
  /** `inline` covers this zone; `page` takes a drop anywhere on the document; `none` shows nothing. */
  overlay?: "inline" | "page" | "none";
  overlayLabel?: ReactNode;
  /** Called once per drop/pick batch with the accepted File objects. */
  onFiles: (files: File[]) => void;
  onDropStart?: (files: File[]) => void;
  onError?: (file: File, error: string) => void;
  /**
   * Turns a drop into files. Default: `dataTransfer.files`. Pass a resolver to
   * walk dropped folders (DataTransferItem entries), which `files` omits.
   */
  resolveFiles?: (transfer: DataTransfer) => File[] | Promise<File[]>;
  /** Called when `resolveFiles` rejects. */
  onResolveError?: (error: unknown) => void;
  className?: string;
  children?: ReactNode;
  /**
   * Not taking files right now (e.g. a batch is uploading). Drags are still
   * cancelled, so a drop never navigates the tab to the file, but no overlay
   * is offered and the cursor shows no-drop.
   */
  disabled?: boolean;
}

/** Accept everything; callers that need narrower sets supply their own string. */
export const commonUploadAccept = "*/*";

function DropZoneOverlay({
  label = "Drop files here",
  mode = "page",
}: {
  label?: ReactNode;
  mode?: "inline" | "page";
}) {
  const card = (
    <span className="flex min-w-0 max-w-full items-center gap-2 px-4 text-prose font-medium text-ink">
      <Upload className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
  if (mode === "inline") {
    return (
      <div aria-hidden className="pointer-events-none absolute inset-3 z-10 flex items-center justify-center rounded-card border border-dashed border-brand-ink bg-canvas/90">
        {card}
      </div>
    );
  }
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-overlay flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm">
      <div className="flex min-h-32 w-full max-w-md items-center justify-center rounded-card border border-dashed border-brand-ink bg-canvas">
        {card}
      </div>
    </div>
  );
}

export function fileMatchesAccept(
  file: Pick<File, "name" | "type">,
  accept: string,
): boolean {
  if (!accept || accept === "*" || accept === "*/*") return true;
  return accept.split(",").some((raw) => {
    const token = raw.trim();
    if (!token) return false;
    if (token === "*/*") return true;
    if (token.endsWith("/*")) {
      return file.type.startsWith(token.slice(0, -1));
    }
    if (token.startsWith(".")) {
      return file.name.toLowerCase().endsWith(token.toLowerCase());
    }
    return file.type === token;
  });
}

const DEFAULT_ACCEPT = commonUploadAccept;

export const DropZone = forwardRef<DropZoneHandle, DropZoneProps>(function DropZone(
  {
    accept = DEFAULT_ACCEPT,
    multiple = true,
    maxSizeMB,
    overlay = "page",
    overlayLabel = "Drop files here",
    onFiles,
    onDropStart,
    onError,
    resolveFiles,
    onResolveError,
    className,
    children,
    disabled = false,
    ...rest
  },
  ref,
) {
  const [dragging, setDragging] = useState(false);
  const dragCounterRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({
    openPicker() {
      if (!disabled) inputRef.current?.click();
    },
    addFiles(files: File[]) {
      if (!disabled) handleFiles(files);
    },
  }));

  const handleFiles = useCallback(
    (rawFiles: File[]) => {
      // Enforce single-file contract before type/size filtering.
      const candidates = multiple ? rawFiles : rawFiles.slice(0, 1);
      const accepted: File[] = [];
      for (const file of candidates) {
        if (!fileMatchesAccept(file, accept)) {
          onError?.(file, `File type not accepted: ${file.type || file.name}`);
          continue;
        }
        if (maxSizeMB !== undefined && file.size > maxSizeMB * 1024 * 1024) {
          onError?.(file, `File exceeds ${maxSizeMB} MB limit`);
          continue;
        }
        accepted.push(file);
      }
      if (accepted.length > 0) {
        onFiles(accepted);
      }
    },
    [accept, maxSizeMB, multiple, onError, onFiles],
  );

  const latest = useRef({ disabled, handleFiles, onDropStart, resolveFiles, onResolveError });
  latest.current = { disabled, handleFiles, onDropStart, resolveFiles, onResolveError };

  useEffect(() => {
    if (disabled) {
      // If disabled flips true mid-drag, clear any stuck overlay/state.
      setDragging(false);
      dragCounterRef.current = 0;
    }
  }, [disabled]);

  useEffect(() => {
    // Only a drag that carries files is ours; text or an element being
    // dragged inside the page passes through untouched.
    const carriesFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes("Files"));
    const onDragEnter = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current += 1;
      if (dragCounterRef.current !== 1 || latest.current.disabled) return;
      setDragging(true);
      if (e.dataTransfer?.items) {
        const files = Array.from(e.dataTransfer.items)
          .filter((i) => i.kind === "file")
          .map((i) => i.getAsFile())
          .filter((f): f is File => f !== null);
        latest.current.onDropStart?.(files);
      }
    };
    // Drag depth, not a boolean: dragleave fires when the pointer crosses
    // onto a child, so a plain flag flickers off over every inner element.
    const onDragLeave = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) setDragging(false);
    };
    const onDragOver = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = latest.current.disabled ? "none" : "copy";
    };
    const onDrop = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      dragCounterRef.current = 0;
      setDragging(false);
      const transfer = e.dataTransfer;
      if (!transfer || latest.current.disabled) return;
      const { resolveFiles: resolve, onResolveError: fail, handleFiles: accept } = latest.current;
      if (!resolve) {
        accept(Array.from(transfer.files));
        return;
      }
      Promise.resolve()
        .then(() => resolve(transfer))
        .then((files) => latest.current.handleFiles(files), (error) => fail?.(error));
    };

    const target = overlay === "page" ? document : containerRef.current;
    if (!target) return;
    target.addEventListener("dragenter", onDragEnter as EventListener);
    target.addEventListener("dragleave", onDragLeave as EventListener);
    target.addEventListener("dragover", onDragOver as EventListener);
    target.addEventListener("drop", onDrop as EventListener);
    return () => {
      target.removeEventListener("dragenter", onDragEnter as EventListener);
      target.removeEventListener("dragleave", onDragLeave as EventListener);
      target.removeEventListener("dragover", onDragOver as EventListener);
      target.removeEventListener("drop", onDrop as EventListener);
    };
  }, [overlay]);

  return (
    <div ref={containerRef} className={cn("relative", className)} data-drop-active={dragging || undefined} {...rest}>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) handleFiles(files);
          e.target.value = "";
        }}
      />
      {children}
      {dragging && overlay === "inline" ? (
        <DropZoneOverlay mode="inline" label={overlayLabel} />
      ) : null}
      {dragging && overlay === "page" ? (
        <DropZoneOverlay mode="page" label={overlayLabel} />
      ) : null}
    </div>
  );
});
