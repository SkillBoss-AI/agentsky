import { useEffect, useState } from "react";
import { DocxEditor } from "@docx-editor.dev/react";
import { Minus, Plus } from "lucide-react";
import { useDocxDraft } from "@web/editor/docx-draft";
import "@docx-editor.dev/core/styles/editor.css";

function useDark() {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const [dark, setDark] = useState(query.matches);
  useEffect(() => {
    const change = (event) => setDark(event.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return dark;
}

export function DocxCanvas({ value, disabled, onChange, onPendingChange }) {
  const dark = useDark();
  const [zoom, setZoom] = useState(1);
  const { ref, document, error, changed, retry } = useDocxDraft({ value, onChange, onPendingChange });
  return (
    <div className="doc-editor" aria-label="Word document">
      {error && <p className="editor-note alert" role="alert">{error} <button type="button" className="link" onClick={retry}>Retry</button></p>}
      <div className="doc-tools" role="group" aria-label="Document zoom">
        <span className="doc-tools-space" />
        <button type="button" className="tool-button" aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom((level) => Math.max(0.5, level - 0.25))}><Minus size={14} aria-hidden /></button>
        <span className="doc-zoom">{Math.round(zoom * 100)}%</span>
        <button type="button" className="tool-button" aria-label="Zoom in" disabled={zoom >= 2} onClick={() => setZoom((level) => Math.min(2, level + 0.25))}><Plus size={14} aria-hidden /></button>
      </div>
      <div className="doc-word">
        <DocxEditor ref={ref} document={document} zoom={zoom} mode={disabled ? "view" : "edit"}
          chrome={false} menu={false} rulers={false} navigation={false} contextMenu={false}
          colorMode={dark ? "dark" : "light"}
          onChange={changed} />
      </div>
    </div>
  );
}
