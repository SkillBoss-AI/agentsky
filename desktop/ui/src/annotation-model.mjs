// The comments a person leaves on a page in the Preview, kept as the web preview keeps them.

let sequence = 0;
const uid = () => `pa_${Date.now().toString(36)}_${(sequence += 1)}`;

/** A comment says something when it has words or a picture. */
export function hasContent(annotation) {
  return Boolean(annotation.text.trim() || annotation.images?.length);
}

/** The chip text for one selection, as the sent message presents it. */
export function targetLabel(selection) {
  if (selection.kind === "region") return "Area";
  return selection.label || selection.role || "element";
}

/**
 * The next comment list after the page reports a selection: shift-click joins
 * the open comment; anything else settles the open one (an empty draft is
 * dropped, a typed one kept) and starts a new numbered comment.
 */
export function afterSelect(list, openId, selection, additive, artifact) {
  const open = openId ? list.find((entry) => entry.id === openId) : null;
  if (additive && open) return { list: list.map((entry) => (entry.id === open.id ? { ...entry, selections: [...entry.selections, selection] } : entry)), openId: open.id, dropped: [] };
  const dropped = open && !hasContent(open) ? open.selections.map((entry) => entry.id) : [];
  const kept = list.filter((entry) => !(open && entry.id === open.id && !hasContent(entry))).map((entry) => (open && entry.id === open.id ? { ...entry, committed: true } : entry));
  const id = uid();
  const number = Math.max(0, ...kept.map((entry) => entry.number)) + 1;
  return { list: [...kept, { id, number, text: "", images: [], selections: [selection], committed: false, ...(artifact ? { artifact } : {}) }], openId: id, dropped };
}

/** Comments renumbered 1…n in the order they were made, as the web numbers what is left after a removal. */
export function renumber(list) {
  return list.map((entry, index) => (entry.number === index + 1 ? entry : { ...entry, number: index + 1 }));
}
