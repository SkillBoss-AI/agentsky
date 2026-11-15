const sites = (value) => String(value ?? "").split(/[\s,]+/).filter(Boolean);

/** Only changed metadata and a newly typed value belong in an edit. Missing destination metadata must never clear an existing grant. */
export function secretEditPatch(secret, { name, value, hosts }) {
  const patch = {};
  if (name.trim() !== secret.name) patch.name = name;
  if (value) patch.value = value;
  if (Array.isArray(secret.hosts) && JSON.stringify(sites(hosts)) !== JSON.stringify(secret.hosts)) patch.hosts = hosts;
  return patch;
}
