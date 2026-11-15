import { useEffect, useRef } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Bold, Code, Heading1, Heading2, Heading3, Italic, List, ListOrdered, ListTodo, Redo2, Table, Underline, Undo2 } from "lucide-react";
import { buildDocEditorExtensions } from "@web/editor/extensions";
import { splitFrontmatter } from "@web/editor/markdown-roundtrip";
import { appendDocPiecesWhenIdle, docMarkdownForEditor, splitDocMarkdownForProgressiveLoad, whenEditorIdle } from "@web/editor/progressive-load";
import { createDocSourceBlocks } from "@web/editor/source-blocks";
import styles from "@web/editor/markdown-canvas.module.css";

function Tool({ label, icon: Glyph, active, disabled, onClick }) {
  return (
    <button type="button" className={`tool-button${active ? " is-on" : ""}`} title={label} aria-label={label} aria-pressed={active === undefined ? undefined : Boolean(active)} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={onClick}>
      <Glyph size={15} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

/** The document as it was opened; the editor owns it from then on, so a reload mounts a new one. */
export function MarkdownCanvas({ value, onChange, disabled, plainText = false }) {
  const callbacks = useRef({ onChange, plainText });
  callbacks.current = { onChange, plainText };
  const frontmatter = useRef(splitFrontmatter(value).frontmatter);
  const pieces = useRef(null);
  pieces.current ??= plainText ? [] : splitDocMarkdownForProgressiveLoad(splitFrontmatter(value).content);
  const loading = useRef({ edited: false });
  const sources = useRef(null);
  const sourceBlocks = (editor) => sources.current ??= createDocSourceBlocks(editor, splitFrontmatter(value).content);
  const content = (text) => plainText
    ? { type: "doc", content: text.split("\n").map((line) => ({ type: "paragraph", ...(line ? { content: [{ type: "text", text: line }] } : {}) })) }
    : docMarkdownForEditor(pieces.current[0]);
  const emit = (editor) => {
    const next = callbacks.current.plainText
      ? editor.getText({ blockSeparator: "\n" })
      : frontmatter.current + sourceBlocks(editor).markdown();
    callbacks.current.onChange(next);
  };
  const editor = useEditor({
    extensions: buildDocEditorExtensions(),
    injectCSS: false,
    immediatelyRender: true,
    content: content(value),
    ...(plainText ? {} : { contentType: "markdown" }),
    editable: !disabled,
    editorProps: { attributes: { role: "textbox", "aria-label": "Document content", "aria-multiline": "true", class: "doc-canvas-body" } },
    onUpdate: ({ editor }) => {
      if (loading.current) loading.current.edited = true;
      else emit(editor);
    },
  });
  const active = useEditorState({ editor, selector: ({ editor }) => editor ? {
    bold: editor.isActive("bold"), italic: editor.isActive("italic"), underline: editor.isActive("underline"),
    h1: editor.isActive("heading", { level: 1 }), h2: editor.isActive("heading", { level: 2 }), h3: editor.isActive("heading", { level: 3 }),
    bullet: editor.isActive("bulletList"), ordered: editor.isActive("orderedList"), task: editor.isActive("taskList"),
    code: editor.isActive("codeBlock"), table: editor.isActive("table"),
    undo: editor.can().undo(), redo: editor.can().redo(),
  } : null });
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  useEffect(() => {
    if (!editor) return;
    const state = { edited: false };
    loading.current = state;
    let stopPreparing = () => {};
    const stop = appendDocPiecesWhenIdle(editor, pieces.current.slice(1), () => {
      loading.current = null;
      if (state.edited) emit(editor);
      if (!callbacks.current.plainText) stopPreparing = whenEditorIdle(() => { if (!editor.isDestroyed && editor.isEditable) sourceBlocks(editor); });
    });
    return () => {
      stop();
      stopPreparing();
    };
  }, [editor]);
  const run = (command) => () => command(editor.chain().focus()).run();
  const actions = [
    { label: "Bold", icon: Bold, active: active?.bold, run: run((chain) => chain.toggleBold()) },
    { label: "Italic", icon: Italic, active: active?.italic, run: run((chain) => chain.toggleItalic()) },
    { label: "Underline", icon: Underline, active: active?.underline, run: run((chain) => chain.toggleUnderline()) },
    { label: "Heading 1", icon: Heading1, active: active?.h1, run: run((chain) => chain.toggleHeading({ level: 1 })) },
    { label: "Heading 2", icon: Heading2, active: active?.h2, run: run((chain) => chain.toggleHeading({ level: 2 })) },
    { label: "Heading 3", icon: Heading3, active: active?.h3, run: run((chain) => chain.toggleHeading({ level: 3 })) },
    { label: "Bullet list", icon: List, active: active?.bullet, run: run((chain) => chain.toggleBulletList()) },
    { label: "Numbered list", icon: ListOrdered, active: active?.ordered, run: run((chain) => chain.toggleOrderedList()) },
    { label: "Checklist", icon: ListTodo, active: active?.task, run: run((chain) => chain.toggleTaskList()) },
    { label: "Table", icon: Table, active: active?.table, run: run((chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true })) },
    { label: "Code block", icon: Code, active: active?.code, run: run((chain) => chain.toggleCodeBlock()) },
  ];
  return (
    <div className="doc-editor">
      <div className="doc-tools" role="toolbar" aria-label="Document formatting">
        <Tool label="Undo" icon={Undo2} disabled={disabled || !active?.undo} onClick={run((chain) => chain.undo())} />
        <Tool label="Redo" icon={Redo2} disabled={disabled || !active?.redo} onClick={run((chain) => chain.redo())} />
        {!plainText && <span className="doc-tools-rule" aria-hidden />}
        {!plainText && actions.map((action) => <Tool key={action.label} label={action.label} icon={action.icon} active={action.active} disabled={disabled} onClick={action.run} />)}
      </div>
      <EditorContent editor={editor} className={`${styles.canvas} doc-canvas`} />
    </div>
  );
}
