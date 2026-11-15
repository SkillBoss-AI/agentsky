"use strict";

const BRAND = require("../../brand");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PANE = (anchor) => `x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?${anchor}`;

/**
 * Every macOS permission the app can need, with the Settings pane that grants it and what it is for. `restart` marks
 * a grant macOS applies only after the app is reopened.
 */
const PERMISSIONS = Object.freeze({
  accessibility: { name: "Accessibility", zh: "辅助功能", pane: PANE("Privacy_Accessibility"), purpose: "lets agents read and operate other apps (computer use)", zhPurpose: "让智能体读取和操作其他应用（电脑操控）", restart: false },
  screen: { name: "Screen & System Audio Recording", zh: "录屏与系统录音", pane: PANE("Privacy_ScreenCapture"), purpose: "lets agents see app windows and take screenshots", zhPurpose: "让智能体看到应用窗口、截图", restart: true },
  microphone: { name: "Microphone", zh: "麦克风", pane: PANE("Privacy_Microphone"), purpose: "dictation and meeting notes", zhPurpose: "语音输入和会议记录", restart: false },
  camera: { name: "Camera", zh: "摄像头", pane: PANE("Privacy_Camera"), purpose: "video in calls an agent joins", zhPurpose: "智能体参加的通话里的视频", restart: false },
  full_disk: { name: "Full Disk Access", zh: "完全磁盘访问权限", pane: PANE("Privacy_AllFiles"), purpose: "reading app data such as WeChat or Mail history", zhPurpose: "读取微信、邮件等应用的数据", restart: true },
  automation: { name: "Automation", zh: "自动化", pane: PANE("Privacy_Automation"), purpose: "controlling apps such as Mail, Notes or Music by script", zhPurpose: "用脚本控制邮件、备忘录、音乐等应用", restart: false },
  input_monitoring: { name: "Input Monitoring", zh: "输入监控", pane: PANE("Privacy_ListenEvent"), purpose: "the Esc key that stops an agent, and Computer History", zhPurpose: "按 Esc 停止智能体、电脑历史记录", restart: true },
  notifications: { name: "Notifications", zh: "通知", pane: "x-apple.systempreferences:com.apple.Notifications-Settings.extension", purpose: "reminders and \"needs you\" alerts", zhPurpose: "提醒和“需要你确认”的通知", restart: false },
});

const PERMISSION_NAMES = Object.freeze(Object.keys(PERMISSIONS));

/** A file only Full Disk Access can read; reading it is the one way to tell whether that grant is on. */
const FULL_DISK_PROBE = path.join(os.homedir(), "Library", "Application Support", "com.apple.TCC", "TCC.db");

/**
 * Whether this app holds one permission now: "granted", "missing", or "unknown" for a grant macOS gives no way to
 * read (automation, input monitoring, notifications).
 */
function permissionStatus(which, { systemPreferences, readable = (file) => { fs.accessSync(file, fs.constants.R_OK); return true; } }) {
  switch (which) {
    case "accessibility": return systemPreferences.isTrustedAccessibilityClient(false) ? "granted" : "missing";
    case "screen":
    case "microphone":
    case "camera": return systemPreferences.getMediaAccessStatus(which) === "granted" ? "granted" : "missing";
    case "full_disk": try { return readable(FULL_DISK_PROBE) ? "granted" : "missing"; } catch { return "missing"; }
    default: return "unknown";
  }
}

/** The steps the person follows in System Settings, in their language. */
function permissionSteps(which, zh = false, appName = BRAND.productName) {
  const entry = PERMISSIONS[which];
  const steps = zh
    ? [`系统设置已经打开到「隐私与安全性 › ${entry.zh}」。`, `在列表里找到「${appName}」，把右边的开关打开。`, "如果没看到它：点列表下面的「+」，在「应用程序」里选它，再打开开关。", "系统要你输入密码或按指纹时照做。"]
    : [`System Settings is open at Privacy & Security › ${entry.name}.`, `Find ${appName} in the list and turn its switch on.`, `Not in the list? Click + under it, choose ${appName} in Applications, then turn it on.`, "Enter your password or use Touch ID if macOS asks."];
  if (entry.restart) steps.push(zh ? `打开后要重新打开「${appName}」才生效。` : `macOS applies it once ${appName} is reopened.`);
  return steps;
}

/** The grants the app's own one-grant sheet handles; the others open their System Settings pane directly. */
const SHEET_GRANTS = new Set(["accessibility", "screen", "microphone", "notifications"]);

/**
 * Gets one permission turned on for the person. Accessibility, Screen Recording, the microphone and notifications
 * show the app's one-grant sheet (`showSheet(kind)`), whose button takes the person to the switch; the camera asks
 * macOS directly; the rest open their System Settings pane. `waitMs` polls until the grant is on. Answers
 * `{ which, status, restart, steps }`, the steps in the person's language for the agent to repeat when still missing.
 */
function createPermissionRequester({ systemPreferences, shell, showSheet, readable, chinese = () => false, now = () => Date.now(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const status = (which) => permissionStatus(which, { systemPreferences, readable });
  return {
    status,
    list() {
      return PERMISSION_NAMES.map((which) => ({ which, name: PERMISSIONS[which].name, purpose: PERMISSIONS[which].purpose, status: status(which) }));
    },
    async request(which, { waitMs = 0, reason = "" } = {}) {
      if (!PERMISSIONS[which]) throw new Error(`Unknown permission: ${which}. Use one of ${PERMISSION_NAMES.join(", ")}.`);
      const before = status(which);
      if (before === "granted") return { which, status: before, restart: false, steps: [] };
      if (which === "camera") {
        const allowed = await systemPreferences.askForMediaAccess(which).catch(() => false);
        if (allowed) return { which, status: "granted", restart: false, steps: [] };
      }
      if (SHEET_GRANTS.has(which)) showSheet(which);
      else await shell.openExternal(PERMISSIONS[which].pane);
      const zh = /[\u3400-\u9fff]/.test(reason) || chinese();
      const deadline = now() + Math.max(0, Math.min(waitMs, 300_000));
      let current = status(which);
      while (current !== "granted" && now() < deadline) {
        await sleep(1000);
        current = status(which);
      }
      return { which, status: current, restart: current === "granted" && PERMISSIONS[which].restart, steps: current === "granted" ? [] : permissionSteps(which, zh) };
    },
  };
}

module.exports = { PERMISSIONS, PERMISSION_NAMES, permissionStatus, permissionSteps, createPermissionRequester };
