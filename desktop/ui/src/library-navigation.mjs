import { FILE_TYPE_KEYS } from "./web-app-copy.mjs";

/** Whether a section is one of the Files list's Types rather than a page of its own. */
export function isFileType(section) {
  return FILE_TYPE_KEYS.includes(section);
}

/** The Type column's values with their labels from the shared section labels; `translate` turns each into the page's language. */
export function fileTypes(sections, translate = (text) => text) {
  return FILE_TYPE_KEYS.flatMap((id) => {
    if (id === "all") return [{ id, label: translate("All") }];
    const section = sections.find(({ key }) => key === id);
    return section ? [{ id, label: translate(section.label) }] : [];
  });
}

export function librarySectionLabel(section, labels) {
  return isFileType(section) ? "Files" : labels[section] ?? section;
}
