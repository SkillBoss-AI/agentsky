import { html, useCallback, useEffect, useMemo, useState } from "htm/preact/standalone";
import { mountCatalog, mountCatalogAbout, mountCatalogExamples, mountCatalogFacts, mountCatalogIdentity } from "/editors/catalog.mjs";
import { CatalogIsland, renderCatalogSlot as mountSlot, clearCatalogSlot as clearSlot } from "./catalog-island.mjs";
import * as bridge from "./bridge.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { savedAgentKey } from "./my-agents.mjs";
import { Button, Notice, PageFrame, StatePanel } from "./parts.mjs";
import { MakerPanel } from "./market-listing.mjs";
import { MarketMark, MarketToolbar } from "./market-parts.mjs";
import { LIST_SEPARATOR, t } from "./i18n.mjs";
import { registerPage, usePageShown } from "./pages.mjs";
import { unchanged } from "./page-memory.mjs";
import { MyAgentsSection } from "./my-agents.mjs";
import { shownAgents } from "./market-order.mjs";

function marketAction(agent, starter) {
  const label = starter.label(agent);
  return html`<button type="button" class="ui-button" data-variant="outline" data-size="sm" data-market-use data-market-on-web=${starter.onWeb(agent) || undefined} data-tooltip=${starter.onWeb(agent) ? t("Opens on agentsky.dev") : null} disabled=${starter.busy !== null} onClick=${(event) => { event.stopPropagation(); starter.start(agent); }}>${label}</button>`;
}

const marketMark = (agent) => html`<${MarketMark} agent=${agent} size=${40} />`;

function MarketCards({ agents, starter, onDetails }) {
  return html`<${CatalogIsland} mount=${mountCatalog} props=${{ agents, starter, onDetails, t, render: mountSlot, clear: clearSlot, mark: marketMark, action: marketAction }} />`;
}

function useStart({ options, chooseAgent, chooseExperience, openChat }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const offered = (agentType) => (options ?? []).some((entry) => entry.agentType === agentType);
  const start = async (agent) => {
    const use = agent.use;
    setError(null);
    if (use.kind === "saved" && offered(savedAgentKey(use.agentId))) return chooseAgent(savedAgentKey(use.agentId));
    if (use.kind === "engine" && offered(use.agentType)) return chooseAgent(use.agentType);
    if (use.kind === "experience") return chooseExperience(agent);
    if (use.kind !== "handle") return bridge.market.openOnWeb({ path: use.kind === "web" ? use.path : `/market/${agent.handle}` });
    setBusy(agent.handle);
    try {
      const started = await bridge.market.use({ handle: agent.handle, title: agent.name, fee: agent.fee, feeDetail: agent.price.detail });
      if (started.started) await openChat(started.id);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(null);
    }
    return undefined;
  };
  const onWeb = (agent) => agent.use.kind === "web" || (agent.use.kind === "engine" && !offered(agent.use.agentType));
  const label = (agent) => html`${busy === agent.handle ? html`<${Spinner} />` : null}${t("Use")}`;
  return { start, busy, error, label, onWeb };
}

function AgentPage({ handle, seed, onBack, starter }) {
  const [agent, setAgent] = useState(seed ?? null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (seed?.private) return;
    bridge.market.read({ handle }).then((read) => setAgent({ ...read, state: seed?.state ?? read.state }), (cause) => setError(cause.message));
  }, [handle, seed]);
  const back = { label: t("Agents"), onClick: onBack };
  if (!agent) return html`<${PageFrame} name="market-agent" title=${t("Agents")} back=${back}>${error ? html`<${Notice} tone="danger">${error}<//>` : html`<p class="quiet"><${Spinner} /> ${t("Loading…")}</p>`}<//>`;
  const facts = [
    [t("Handle"), `@${agent.handle}`, "handle"],
    [t("Categories"), agent.categories.map((label) => t(label)).join(LIST_SEPARATOR) || "—", "categories"],
    [t("Price"), agent.fee ? agent.price.detail : `${agent.price.label}. ${agent.price.detail}`, "price"],
    [t("Tools"), t(agent.mcpServers ? "Can use tools you connect" : "Does not use connected tools"), "tools"],
    agent.account ? [t("Account"), t("Uses your own {account} account. You are asked to connect it the first time.", { account: agent.account }), "account"] : null,
    agent.checked || agent.outOfTheBox ? [t("Checks"), t(agent.outOfTheBox ? "Works out of the box" : "Checked"), "checks"] : null,
    agent.typical ? [t("Typical task"), t(agent.typical.computeIncluded ? "{line} — median of {tasks} tasks in the last 30 days, compute time included" : "{line} — median of {tasks} tasks in the last 30 days", { line: agent.typical.line, tasks: agent.typical.tasks.toLocaleString() }), "typical"] : null,
    agent.completion ? [t("Did the job"), agent.completion, "completion"] : null,
    agent.comparison ? [t("Compared"), agent.comparison, "comparison"] : null,
    agent.stars ? ["GitHub", t("{stars} stars", { stars: agent.stars.stars.toLocaleString() }), "stars", agent.stars.repository] : null,
    agent.maker || agent.website ? [t("Made by"), [agent.maker, agent.website ? new URL(agent.website).hostname : null].filter(Boolean).join(" · "), "maker", agent.website] : null,
  ].filter(Boolean);
  return html`
    <${PageFrame} name="market-agent" title=${agent.name} back=${back}
      actions=${agent.use ? html`<button type="button" class="ui-button" data-variant="default" data-size="sm" data-market-use disabled=${starter.busy !== null} data-market-on-web=${starter.onWeb(agent) || undefined} data-tooltip=${starter.onWeb(agent) ? t("Opens on agentsky.dev") : null} onClick=${() => starter.start(agent)}>${starter.label(agent)}</button>` : null}>
      <${CatalogIsland} mount=${mountCatalogIdentity} props=${{ handle: agent.handle, name: agent.name, tagline: agent.tagline, maker: agent.maker, price: agent.price.label, t,
          mark: html`<${MarketMark} agent=${agent} size=${44} />`, render: mountSlot, clear: clearSlot }} />
      ${starter.error ? html`<${Notice} tone="danger">${starter.error}<//>` : null}
      ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
      ${agent.description || agent.does.length || agent.doesNot.length ? html`
        <section class="agents-panel" aria-label=${t("About")}>
          <h3>${t("About")}</h3>
          <${CatalogIsland} mount=${mountCatalogAbout} props=${{ description: agent.description, does: agent.does, doesNot: agent.doesNot, doesLabel: t("Does"), doesNotLabel: t("Does not") }} />
        </section>
      ` : null}
      <section class="agents-panel" aria-label=${t("Details")}>
        <${CatalogIsland} mount=${mountCatalogFacts} props=${{ facts, onOpen: (url) => bridge.app.openExternal({ url }) }} />
      </section>
      ${agent.examples.length ? html`<section class="agents-panel" aria-label=${t("Example tasks")}><${CatalogIsland} mount=${mountCatalogExamples} props=${{ examples: agent.examples, title: t("Example tasks") }} /></section>` : null}
      ${agent.own && !agent.private ? html`<${MakerPanel} handle=${agent.handle} title=${agent.name} onRemoved=${back.onClick} />` : null}
    <//>
  `;
}

function MarketPage(props) {
  return html`<${CloudGate} feature=${t("Agents")}><${MarketContent} ...${props} /></${CloudGate}>`;
}

function MarketContent({ agents: options, payload, chooseAgent, chooseExperience, openStarted: openChat }) {
  const [market, setMarket] = useState(null);
  const [error, setError] = useState(null);
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState(payload?.handle ?? null);
  const starter = useStart({ options, chooseAgent, chooseExperience, openChat });
  const [noAgents, setNoAgents] = useState(false);
  const [create, setCreate] = useState(0);

  const load = useCallback(() => {
    setError(null);
    bridge.market.list().then((next) => setMarket((current) => unchanged(current, next)), (cause) => setError(cause.message));
  }, []);
  useEffect(load, [load]);
  useEffect(() => bridge.onRefreshed(["market"], load), [load]);
  usePageShown(load);

  const shown = useMemo(() => (market ? shownAgents(market.agents, category, query, market.categories) : []), [market, category, query]);
  const tabs = market ? [{ id: "all", label: t("All") }, ...market.categories.map((category) => ({ ...category, label: t(category.label) }))] : [];
  const discover = shown.filter((agent) => !agent.private);
  const searching = Boolean(query.trim()) || category !== "all";
  const empty = Boolean(market) && discover.length === 0;
  const newAgent = html`<${Button} size="sm" data-add-agent onClick=${() => setCreate((count) => count + 1)}><${Icon} name="plus" size=${16} /> ${t("New agent")}<//>`;

  if (opened) {
    return html`<${AgentPage} key=${opened} handle=${opened} seed=${market?.agents.find((agent) => agent.handle === opened) ?? null} onBack=${() => setOpened(null)} starter=${starter} />`;
  }
  const content = html`
    ${error ? html`<${Notice} tone="danger">${error} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${load}>${t("Try again")}</button><//>` : null}
    ${starter.error ? html`<${Notice} tone="danger">${starter.error}<//>` : null}
    <${MarketToolbar} tabs=${tabs} value=${category} onChange=${setCategory} query=${query} onQuery=${setQuery} placeholder=${t("Search agents")} label=${t("Categories")} />
    <${MyAgentsSection} options=${options} payload=${payload} chooseAgent=${chooseAgent} openChat=${openChat} query=${query} create=${create} onEmpty=${setNoAgents} />
    <section class="plugin-section" aria-label=${t("Discover")}>
      <div class="plugin-section-head"><h3>${t("Discover")}</h3>${noAgents && !(empty && !searching) ? html`<span class="toolbar-space"></span>${newAgent}` : null}</div>
      ${market === null && !error ? html`<p class="quiet"><${Spinner} /> ${t("Loading agents…")}</p>` : null}
      ${empty && searching ? html`<${StatePanel} title=${t("No agents match")}>${t("Try a different search or category.")}</${StatePanel}>` : null}
      ${empty && !searching && noAgents ? html`<${StatePanel} title=${t("No agents yet")} action=${newAgent} />` : null}
      ${discover.length ? html`<${MarketCards} agents=${discover} starter=${starter} onDetails=${setOpened} />` : null}
    </section>
  `;
  return html`
    <${PageFrame} name="market" title=${t("Agents")}>
      <div class="market-section">
        ${content}
      </div>
    <//>
  `;
}

registerPage({ id: "market", title: t("Agents"), icon: "lucide-store", order: 22, keep: true, render: (context) => html`<${MarketPage} ...${context} />` });
