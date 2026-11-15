import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { MarkdownCanvas } from "./markdown.jsx";
import { DocxCanvas } from "./docx.jsx";
import { OfficeEditor } from "./office.jsx";
import "./editors.css";

export { artifactEditingDocument, isArtifactSelection, updateArtifactElement } from "@web/lib/artifact-html-edit";
export { createPageSession } from "@web/lib/artifact-page-session";
export { PAGE_BLOCKS, usableEmbedAddress, usableMediaSource } from "@web/lib/artifact-page-blocks";
export { pageCommentTarget, pageCommentWords } from "@web/lib/artifact-page-comment";
export { newTodoId } from "@web/editor/todo-id";

function mount(Component) {
  return (element, props) => {
    const root = createRoot(element);
    root.render(createElement(Component, props));
    return {
      update: (next) => root.render(createElement(Component, next)),
      destroy: () => root.unmount(),
    };
  };
}

/** Mounts the rich Markdown (or plain text) editor into `element`; `props` are `{value, onChange, disabled, plainText}`. */
export const mountMarkdownEditor = mount(MarkdownCanvas);

/** Mounts the Word editor into `element`; `props` are `{value (base64 DOCX), onChange, onPendingChange, disabled}`. */
export const mountDocxEditor = mount(DocxCanvas);

/** Mounts the spreadsheet or presentation editor into `element`; `props` are `{kind ("sheet" | "slides"), value (base64 XLSX or PPTX), fileName, onChange, onPendingChange, disabled, onUnopened}`; `onUnopened` hears that a presentation could not be opened at all. */
export const mountOfficeEditor = mount(OfficeEditor);
