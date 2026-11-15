"use strict";

/** Gives stateful embedded views one owner per app window while registering each IPC route once. */
function registerForWindows(register, options) {
  const instances = new Map();
  const make = (owner) => {
    const handlers = new Map();
    const deliver = (channel, payload) => { if (owner && !owner.isDestroyed()) owner.webContents.send(channel, payload); };
    const value = register({ ...options, handle: (name, handler) => handlers.set(name, handler), window: () => owner,
      ...(owner ? { partition: `agentsky-${options.kind}-${owner.id}`, send: deliver, sendToPage: deliver } : {}),
    });
    return { handlers, value };
  };
  const template = make(null);
  const current = () => {
    const owner = options.window();
    if (!owner || owner.isDestroyed()) return template;
    if (!instances.has(owner)) {
      const instance = make(owner);
      instances.set(owner, instance);
      owner.once("closed", () => {
        instance.value.signedOut?.();
        instance.value.dispose?.();
        instances.delete(owner);
      });
    }
    return instances.get(owner);
  };
  for (const name of template.handlers.keys()) options.handle(name, (payload) => current().handlers.get(name)(payload));
  return new Proxy({}, { get(_target, key) {
    if (key === "pages") return () => [template, ...instances.values()].flatMap(instance => instance.value.pages?.() ?? []);
    if (key === "signedOut") return () => { template.value.signedOut?.(); for (const instance of instances.values()) instance.value.signedOut?.(); };
    return (...args) => { const value = current().value; return value[key](...args); };
  } });
}

module.exports = { registerForWindows };
