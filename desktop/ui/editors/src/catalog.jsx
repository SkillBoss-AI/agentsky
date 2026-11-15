import React, { createElement, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { CatalogView } from "@agent/workspace-ui/catalog-view";
import { ArenaCommentField } from "@agent/workspace-ui/arena-comment-field";
import { ArenaStandings } from "@agent/workspace-ui/arena-standings";
import { CatalogPublicationStatus, CatalogPublicationForm } from "@agent/workspace-ui/catalog-publication";
import { CatalogNotices } from "@agent/workspace-ui/catalog-notices";
import { CatalogEarnings } from "@agent/workspace-ui/catalog-earnings";
import { CatalogHosting } from "@agent/workspace-ui/catalog-hosting";
import { CatalogChecks } from "@agent/workspace-ui/catalog-checks";
import { CatalogIdentity } from "@agent/workspace-ui/catalog-identity";
import { CatalogFacts } from "@agent/workspace-ui/catalog-facts";
import { CatalogAbout, CatalogExamples } from "@agent/workspace-ui/catalog-about";

const classes = {
  item: "market-card-item",
  card: "agents-card market-card",
  body: "market-card-body",
  name: "market-card-name",
  meta: "market-maker",
  blurb: "market-tagline",
  action: "market-card-action",
};

function NativeSlot({ value, render, clear, as: Tag = "span", className }) {
  const host = useRef(null);
  useLayoutEffect(() => { render(value, host.current); });
  useLayoutEffect(() => { const node = host.current; return () => clear(node); }, [clear]);
  return <Tag className={["market-native-slot", className].filter(Boolean).join(" ")} ref={host} />;
}

function NativeCatalog({ agents, starter, onDetails, t, render, clear, mark, action }) {
  const entries = agents.map((agent) => ({
    id: agent.handle,
    classes,
    mark: <NativeSlot value={mark(agent)} render={render} clear={clear} />,
    name: <span className="market-name">{agent.name}</span>,
    meta: agent.own ? <span data-market-state>{agent.state ? t("Yours · {state}", { state: t(agent.state) }) : t("Private · Yours")}</span> : null,
    blurb: agent.tagline,
    action: agent.use ? <NativeSlot value={action(agent, starter)} render={render} clear={clear} /> : null,
    cardProps: {
      "data-market-card": agent.handle,
      role: "button",
      tabIndex: 0,
      onClick: () => onDetails(agent.handle),
      onKeyDown: (event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onDetails(agent.handle); }
      },
    },
  }));
  return <CatalogView entries={entries} className="market-grid" label={t("Discover")} />;
}

function NativeYourAgents({ agents, onOpen, describe, t, render, clear, mark, action }) {
  const entries = agents.map((agent) => ({
    id: agent.id,
    classes,
    mark: <NativeSlot value={mark(agent)} render={render} clear={clear} />,
    name: <span className="market-name">{agent.name}</span>,
    meta: describe(agent),
    action: <NativeSlot value={action(agent)} render={render} clear={clear} />,
    cardProps: {
      "data-agent": agent.id,
      role: "button",
      tabIndex: 0,
      "aria-label": t("Open {name}", { name: agent.name }),
      onClick: () => onOpen(agent),
      onKeyDown: (event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(agent); }
      },
    },
  }));
  return <CatalogView entries={entries} className="market-grid" label={t("Your agents")} />;
}

const arenaClasses = {
  table: "ui-table",
  numberHead: "is-number",
  matchesHead: "is-number",
  rankCell: "is-faint is-mono",
  agentLine: "arena-agent-line",
  model: "arena-muted",
  leading: "arena-leading",
  rateCell: "is-number",
  rate: "arena-rate",
  meter: "arena-meter",
  meterLeader: "is-leader",
  meterRest: "",
  rateValue: "is-mono",
  recordCell: "is-number is-mono arena-muted",
  matchesCell: "is-number is-mono arena-muted",
};

function NativeArenaStandings({ rows, agent, trophy, render, clear }) {
  return <ArenaStandings rows={rows} rowKey={(row) => row.label} classes={arenaClasses}
    agent={(row) => <NativeSlot value={agent(row)} render={render} clear={clear} />}
    leadingMark={<NativeSlot value={trophy} render={render} clear={clear} />} />;
}

function mount(Component, element, props, synchronous = false) {
  const root = createRoot(element);
  root.render(createElement(Component, props));
  return { update: (next) => synchronous ? flushSync(() => root.render(createElement(Component, next))) : root.render(createElement(Component, next)), destroy: () => root.unmount() };
}

/** Mounts the arena standings table the web draws; marks stay with the native page. */
export const mountArenaStandings = (element, props) => mount(NativeArenaStandings, element, props);

function NativeCommentInput({ value, onChange, autoFocus, ...props }) {
  const input = useRef(null);
  useLayoutEffect(() => { if (input.current.value !== value) input.current.value = value; });
  return <textarea {...props} ref={input} rows="2" defaultValue={value} onInput={(event) => onChange(event.target.value)} />;
}

const commentClasses = { root: "arena-comment", note: "arena-comment-note", over: "is-over" };
function NativeCommentField(props) {
  return <ArenaCommentField {...props} Input={NativeCommentInput} classes={commentClasses} />;
}

/** Mounts controlled comment fields with synchronous host-value acknowledgement. */
export const mountArenaCommentField = (element, props) => mount(NativeCommentField, element, props, true);

/** Mounts the shared catalog into a native page; its host keeps bridge data and action ownership. */
export const mountCatalog = (element, props) => mount(NativeCatalog, element, props);

/** Mounts the person's own agents in the card the web draws; the sheets and menu stay with the native page. */
export const mountYourAgents = (element, props) => mount(NativeYourAgents, element, props);

function NativeAbout(props) {
  return <CatalogAbout {...props} heading="h4" showEmptyDescription={false} wrapItems={false}
    classes={{ groups: "market-content-flow", group: "market-content-flow" }} />;
}

function NativeExamples(props) {
  return <CatalogExamples {...props} heading="h3" headingClassName="" listClassName="" />;
}

/** Mounts the shared About content while retaining the native page's existing headings and spacing. */
export const mountCatalogAbout = (element, props) => mount(NativeAbout, element, props);

/** Mounts a catalog's static examples; acquisition and task-prefill actions stay with the host. */
export const mountCatalogExamples = (element, props) => mount(NativeExamples, element, props);

function NativeFacts({ facts, onOpen }) {
  return <CatalogFacts className="market-facts" facts={facts.map(([term, value, id, link]) => ({
    id, term, value: link ? <button type="button" className="link" onClick={() => onOpen(link)}>{value}</button> : value,
    rowProps: { "data-market-fact": id },
  }))} />;
}

/** Mounts fact rows while external links stay with the native host. */
export const mountCatalogFacts = (element, props) => mount(NativeFacts, element, props);

function NativeIdentity({ handle, name, tagline, maker, price, t, mark, render, clear }) {
  return <CatalogIdentity name={name} tagline={tagline} className="market-hero" props={{ "data-market-agent": handle }}
    mark={<NativeSlot value={mark} render={render} clear={clear} />}
    meta={{ as: "p", className: "agents-count", props: { "data-market-maker": true }, wrapItems: false, separator: " · ",
      items: [maker ? t("by {maker}", { maker }) : null, price].filter(Boolean).map((label, index) => ({ id: String(index), label })) }} />;
}

/** Mounts the listing identity while its mark loading remains with the native host. */
export const mountCatalogIdentity = (element, props) => mount(NativeIdentity, element, props);

function NativeChecks({ action, runningMark, render, clear, ...props }) {
  return <CatalogChecks {...props} heading="h4" actionPosition="after" nameElement="strong" reasonElement="span" wrapOutcome={false} reasonPrefix=" "
    reportProps={{ "data-listing-checks": props.run?.status ?? "none" }} checkProps={(check) => ({ "data-check": check.id, "data-check-status": check.status })}
    classes={{ hint: "agents-hint", running: "quiet", failed: "quiet", empty: "quiet", list: "listing-checks", reason: "agents-count", actions: "agents-card-actions" }}
    emptyText="The checks have not been run yet." runningPrefix=" " runningMark={<NativeSlot value={runningMark} render={render} clear={clear} />}
    action={<NativeSlot value={action} render={render} clear={clear} />} />;
}

/** Mounts the maker's checks while native polling and run actions remain in their host. */
export const mountCatalogChecks = (element, props) => mount(NativeChecks, element, props);

function NativeHosting({ input, button, render, clear, ...props }) {
  return <CatalogHosting {...props} heading="h4"
    input={attributes => <NativeSlot as="div" value={input(attributes)} render={render} clear={clear} />}
    button={(attributes, outline) => <NativeSlot value={button(attributes, outline)} render={render} clear={clear} />}
    classes={{ description: "agents-hint", addressRow: "form", addressLabel: "field", saveAction: "agents-card-actions", secret: "form", secretHeading: "quiet", note: "agents-hint", actions: "agents-card-actions", error: "alert" }} />;
}

/** Mounts the maker's hosting form; its native host owns the API and transient key. */
export const mountCatalogHosting = (element, props) => mount(NativeHosting, element, props);

function NativePublicationStatus(props) {
  return <CatalogPublicationStatus {...props} classes={{ readError: "quiet" }} publishedProps={{ "data-listing-published": true }} scheduledProps={status => ({ "data-listing-scheduled-check": status })} />;
}

function NativePublicationForm(props) {
  return <CatalogPublicationForm {...props} heading="h4" wrapLabels submitAfterForm
    input={attributes => <NativeSlot as="div" className="field" value={props.input(attributes)} render={props.render} clear={props.clear} />}
    actions={{ ...props.actions, position: "form", labels: { unpublish: "Take Down", submitVersion: "Submit a New Version", submitReview: "Submit for Review" }, submitProps: { "data-listing-submit": true },
      button: (attributes, secondary) => <NativeSlot value={props.button(attributes, secondary)} render={props.render} clear={props.clear} /> }}
    classes={{ hint: "agents-hint", privacy: "agents-hint", form: "form", field: "field", priceHint: "agents-hint", actions: "agents-card-actions", spacer: "toolbar-space", closed: "quiet" }}
    missingProps={{ "data-listing-missing": true }} closedProps={{ "data-listing-closed": true }} closedText="Listing agents for everyone is not open for your workspace." />;
}

/** Mounts a listing's status at the native maker panel's existing position. */
export const mountCatalogPublicationStatus = (element, props) => mount(NativePublicationStatus, element, props);

/** Mounts the publication editor while native actions keep their current controller and confirmation. */
export const mountCatalogPublicationForm = (element, props) => mount(NativePublicationForm, element, props, true);

function NativeEarnings(props) {
  return <CatalogEarnings {...props} compact classes={{ summary: "market-facts", totals: "market-facts", list: "agents-hint", note: "agents-hint" }} />;
}

/** Mounts a maker's income overview and expandable ledger using its existing read-only data. */
export const mountCatalogEarnings = (element, props) => mount(NativeEarnings, element, props);

function NativeNotices(props) {
  return <CatalogNotices {...props} heading="h4" emphasizeTitle classes={{ list: "agents-hint", date: "agents-count" }} />;
}

/** Mounts the maker's notices while its native host owns the existing authorized read. */
export const mountCatalogNotices = (element, props) => mount(NativeNotices, element, props);
