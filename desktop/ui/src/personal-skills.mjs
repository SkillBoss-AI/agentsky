import { html, useEffect, useState } from "htm/preact/standalone";
import { library as bridge } from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { Button, Notice } from "./parts.mjs";
import { ResourceItem } from "./resource-item.mjs";

/** The skills only this person has, which follow them to every workspace. One click adds one to this workspace.
 *  Nothing shows where layers are off or the person has none. */
export function PersonalSkills() {
  const [skills, setSkills] = useState([]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [added, setAdded] = useState([]);
  useEffect(() => { void bridge.personalSkills().then((list) => setSkills(list ?? []), () => {}); }, []);
  const add = async (id) => {
    setBusy(id);
    setError(null);
    try {
      await bridge.promoteSkill({ id });
      setAdded((current) => [...current, id]);
    } catch {
      setError(t("That skill could not be added. Try again."));
    } finally {
      setBusy(null);
    }
  };
  if (!skills.length) return null;
  return html`
    <section class="plugin-section" aria-labelledby="skills-only-you" data-skills-only-you>
      <div class="plugin-section-head"><h3 id="skills-only-you">${t("Only you")}</h3></div>
      ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
      <ul class="skills-only-you">${skills.map((skill) => html`
        <${ResourceItem} key=${skill.id}>
          <span class="skills-only-you-text"><strong>${skill.name ?? ""}</strong><span>${added.includes(skill.id) ? t("Added to the workspace") : skill.base_skill_id ? t("Your change to a shared skill") : skill.description}</span></span>
          ${skill.base_skill_id || added.includes(skill.id) ? null : html`<${Button} variant="secondary" size="sm" disabled=${busy !== null} onClick=${() => void add(skill.id)}>${t("Add to workspace")}</${Button}>`}
        </${ResourceItem}>`)}</ul>
    </section>
  `;
}
