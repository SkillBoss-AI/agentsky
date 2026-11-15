/** Agents most used first, then by name. */
export function byPopularity(agents) {
  return [...agents].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
}

/**
 * The unfiltered Market's order, as the web draws it: first the most-used agent of each category,
 * general-purpose first and coding last, so the opening row shows the range of jobs; then every other
 * agent most used first.
 *
 * @param categories The category vocabulary in display order, each `{ id }`.
 */
export function marketOrder(agents, categories) {
  const ranked = byPopularity(agents);
  const ids = categories.map((category) => category.id);
  const order = [...ids.filter((id) => id === "general"), ...ids.filter((id) => id !== "general" && id !== "code"), ...ids.filter((id) => id === "code")];
  const leaders = [];
  for (const id of order) {
    const top = ranked.find((agent) => agent.categoryIds.includes(id) && !leaders.includes(agent));
    if (top) leaders.push(top);
  }
  return [...leaders, ...ranked.filter((agent) => !leaders.includes(agent))];
}

/** The agents a category tab and a search leave, the person's own first: breadth-first on All with no search, else most used. */
export function shownAgents(agents, category, query, categories = []) {
  const needle = query.trim().toLowerCase();
  const matched = agents.filter((agent) => (category === "all" || (category === "mine" ? agent.own : agent.categoryIds.includes(category)))
    && (!needle || [agent.handle, agent.name, agent.tagline, agent.description].some((text) => text.toLowerCase().includes(needle))));
  const ordered = category === "all" && !needle ? marketOrder(matched, categories) : byPopularity(matched);
  return [...ordered.filter((agent) => agent.own), ...ordered.filter((agent) => !agent.own)];
}
