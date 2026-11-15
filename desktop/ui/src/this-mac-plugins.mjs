/**
 * The plugins This Mac lists. The Mac's browser (`mac:browser`) is the Web browser's Mac half, shown inside the Web
 * browser's card, never as a card of its own; a platform that still lists it as a Mac feature (where it was named
 * "Computer use", beside the real `mac:computer-use`) has it left out here too, so computer use is listed once.
 */
const PART_OF_ANOTHER = new Set(["mac:browser"]);

export function thisMacPlugins(list) {
  if (!Array.isArray(list)) return list;
  return list.some((plugin) => PART_OF_ANOTHER.has(plugin?.id)) ? list.filter((plugin) => !PART_OF_ANOTHER.has(plugin?.id)) : list;
}
