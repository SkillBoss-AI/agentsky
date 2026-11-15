import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import { mountCatalogHosting } from "/editors/catalog.mjs";
import { CatalogIsland, renderCatalogSlot, clearCatalogSlot } from "./catalog-island.mjs";
import * as bridge from "./bridge.mjs";
import { Input } from "./parts.mjs";
import { t } from "./i18n.mjs";

const input = ({ onChange, ...props }) => html`<${Input} ...${props} onInput=${onChange} />`;
const button = ({ children, ...props }, outline) => html`<button type="button" class="ui-button" data-variant=${outline ? "secondary" : "default"} data-size="sm" ...${props}>${children}</button>`;

/** The existing hosting API for an own listing; signing keys live only in this mounted form. */
export function HostingPanel({ handle, onChanged }) {
  const [state, setState] = useState(null);
  const [address, setAddress] = useState("");
  const [secret, setSecret] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const take = useCallback((body) => {
    setState(body);
    setAddress(body.hosting === "seller" ? body.endpoint_url : "");
    if (body.hosting === "seller" && body.secret) setSecret(body.secret);
    if (body.hosting === "platform") setSecret(null);
  }, []);
  useEffect(() => {
    if (typeof bridge.listing.hosting !== "function") return undefined;
    let cancelled = false;
    void bridge.listing.hosting({ handle }).then(body => { if (!cancelled && body) take(body); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [handle, take]);
  const send = async (work, fallback) => {
    setBusy(true); setError(null);
    try { take(await work()); await onChanged?.(); }
    catch (cause) { setError(cause.message || fallback); }
    finally { setBusy(false); }
  };
  if (!state) return null;
  return html`<${CatalogIsland} mount=${mountCatalogHosting} props=${{ state, address, secret, busy, error,
    onAddress: setAddress,
    onSave: () => send(() => bridge.listing.setHosting({ handle, endpointUrl: address.trim() }), t("The address could not be saved.")),
    onReplace: () => send(() => bridge.listing.replaceHostingKey({ handle }), t("The secret could not be replaced.")),
    onSandbox: () => send(() => bridge.listing.sandboxHosting({ handle }), t("This could not be changed.")),
    input, button, render: renderCatalogSlot, clear: clearCatalogSlot }} />`;
}
