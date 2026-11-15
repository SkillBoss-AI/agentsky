"use strict";

/**
 * The one native confirmation the main process shows before a destructive or
 * costly action. Every confirm in the app goes through it, so they all look
 * and answer the same way: a warning alert with the action and Cancel, where
 * Return and Escape both choose Cancel. The action happens only on an explicit
 * press of its button.
 *
 * `dialog` is Electron's dialog module (or a stand-in with `showMessageBox`),
 * and `window()` returns the window the alert attaches to, or null.
 * `translate` resolves message templates in the current interface language;
 * `values` fills their placeholders after translation. The returned confirmation
 * resolves to true only when the person pressed `action`. `cancel` names the safe button when Cancel would be
 * unclear, and an aborted `signal` closes the alert unanswered.
 */
function createConfirm({ dialog, window, translate = (text, values) => text.replace(/\{(\w+)\}/g, (match, name) => values && name in values ? String(values[name]) : match) }) {
  return async function confirm({ message, detail, action, cancel = "Cancel", values, signal }) {
    const options = {
      type: "warning",
      message: translate(String(message ?? ""), values),
      ...(detail ? { detail: translate(String(detail), values) } : {}),
      buttons: [translate(String(action ?? "OK")), translate(cancel)],
      defaultId: 1,
      cancelId: 1,
      ...(signal ? { signal } : {}),
    };
    // Electron treats a null window as "no parent", so the alert still shows when the main window is gone.
    const { response } = await dialog.showMessageBox(window?.() ?? null, options);
    return response === 0;
  };
}

module.exports = { createConfirm };
