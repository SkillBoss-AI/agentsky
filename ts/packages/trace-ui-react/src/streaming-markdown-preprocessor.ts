// Streaming markdown preprocessor: normalises incomplete source that arrives
// token-by-token before the model turn ends.
//
// react-markdown is a batch renderer — it expects a complete, well-formed
// document. When a streaming turn delivers partial source the most common
// breakage is an unclosed fenced code block: everything after the opening
// fence renders as code, collapsing the whole message into one giant block.
// Closing the open fence before handing source to the parser recovers the
// remaining prose in real time.
//
// A second invariant: after `closeIncompleteFences` the source is still valid
// CommonMark — the addition is idempotent once the model supplies the real
// closing delimiter.

/** A CommonMark fence opener: 0–3 spaces, 3+ backticks or tildes, optional
 *  info string. Tildes may not carry a tilde in the info string. */
const FENCE_OPENER = /^( {0,3})(`{3,}|~{3,})([ \t]*)(.*)$/;

/**
 * Appends a closing fence delimiter when `text` ends with an unclosed fenced
 * code block.
 *
 * CommonMark spec (§4.5): a closing fence uses the same delimiter character,
 * has at least as many of them as the opener, and carries no info string
 * (only optional trailing spaces). The shortest valid closer is used.
 *
 * Returns `text` unchanged when there is no unclosed fence — the function is
 * a no-op for completed, well-formed source.
 */
export function closeIncompleteFences(text: string): string {
  const lines = text.split("\n");
  let fenceChar = "";
  let fenceMinLen = 0;

  for (const line of lines) {
    // Strip a trailing \r so CRLF bodies analyse the same as LF bodies.
    const analysis = line.endsWith("\r") ? line.slice(0, -1) : line;
    const match = FENCE_OPENER.exec(analysis);
    if (!match) continue;

    const delim = match[2] ?? "";
    const trailingText = match[4] ?? "";

    if (fenceChar === "") {
      // Opening a new fence.
      // A backtick opener whose info string contains a backtick is not valid
      // (CommonMark §4.5) and is treated as ordinary text by the parser.
      if (delim[0] === "`" && trailingText.includes("`")) continue;
      fenceChar = delim[0] ?? "";
      fenceMinLen = delim.length;
    } else if (
      delim[0] === fenceChar &&
      delim.length >= fenceMinLen &&
      trailingText === ""
    ) {
      // Closing fence.
      fenceChar = "";
      fenceMinLen = 0;
    }
    // Any other fence line (wrong char, too short, has info text) is content.
  }

  if (fenceChar === "") return text; // already closed

  // The source ends inside an open fence. Append a newline then the shortest
  // valid closer so the parser sees a complete fenced block.
  const closer = fenceChar.repeat(fenceMinLen);
  return text.endsWith("\n") ? text + closer : text + "\n" + closer;
}
