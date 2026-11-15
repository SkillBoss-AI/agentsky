/**
 * What every agent is told about the format of a result, on every path that
 * teaches publishing. A format is the person's choice; a page is the default.
 */
export const ARTIFACT_FORMAT_GUIDANCE = "Write a new result as an `.html` page unless the person asks for another format (Markdown, Word, a spreadsheet, slides, a PDF): a page opens, edits, shares and exports like any other result. A result that already exists keeps its format: keep editing Markdown as Markdown and do not convert it unless asked. On a page, keep each block ordinary HTML with a `data-block` attribute (`text`, `heading`, `list`, `checklist`, `quote`, `callout`, `divider`, `image`, `video`, `audio`, `table`, `form`, `embed`), reference images and media by relative path, and write a to-do as `<li><label><input type=\"checkbox\" data-todo-id=\"<unique id>\"><span>words, with @who and YYYY-MM-DD when known</span></label></li>`, so it reaches the person's to-do list.";
