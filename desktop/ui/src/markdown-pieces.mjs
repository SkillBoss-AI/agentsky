import { marked } from "marked";

const LONG_TEXT = 3000;
const PIECE_TEXT = 1200;

/**
 * A long message's Markdown cut between its top-level blocks, so it can be
 * drawn a piece at a time; a short one is one piece. Joined, the pieces are
 * the text.
 */
export function markdownPieces(text) {
  const source = String(text ?? "");
  if (source.length <= LONG_TEXT) return [source];
  const pieces = [];
  let piece = "";
  for (const token of marked.lexer(source)) {
    piece += token.raw;
    if (piece.length >= PIECE_TEXT) {
      pieces.push(piece);
      piece = "";
    }
  }
  if (piece) pieces.push(piece);
  return pieces.join("") === source ? pieces : [source];
}
