// `sky site domain …`: custom domains for a deployed app site. Add one, put the TXT and CNAME records it names at the
// domain's DNS, verify, and the edge serves the app there once its certificate is issued.
import { api } from "./api.js";

export type SiteDomain = { hostname: string; status: string; records: { type: string; name: string; value: string }[] };

export function domainLines(domain: SiteDomain): string[] {
  return [`${domain.hostname}  ${domain.status}`, ...domain.records.map((record) => `  ${record.type.padEnd(5)} ${record.name}  ${record.value}`)];
}

export async function addDomain(name: string, hostname: string): Promise<SiteDomain> {
  return api<SiteDomain>("POST", `/sites/${encodeURIComponent(name)}/domains`, { hostname });
}

export async function listDomains(name: string): Promise<SiteDomain[]> {
  return (await api<{ domains: SiteDomain[] }>("GET", `/sites/${encodeURIComponent(name)}/domains`)).domains;
}

export async function verifyDomain(name: string, hostname: string): Promise<SiteDomain> {
  return api<SiteDomain>("POST", `/sites/${encodeURIComponent(name)}/domains/${encodeURIComponent(hostname)}/verify`);
}

export async function removeDomain(name: string, hostname: string): Promise<void> {
  await api("DELETE", `/sites/${encodeURIComponent(name)}/domains/${encodeURIComponent(hostname)}`);
}
