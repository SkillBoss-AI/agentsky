/** Where a person's turn was sent from. Chat apps keep their own platform name. */
export type TurnSurface =
  | 'web'
  | 'mac'
  | 'phone'
  | 'console'
  | 'share'
  | 'api'
  | 'cli'
  | 'mcp'
  | 'routine'
  | 'goal'
  | (string & {});

/** Where the agent ran the turn: the owner's Mac, or a cloud sandbox. */
export type TurnRunner = { kind: 'mac'; machine: string } | { kind: 'cloud'; provider?: string };

/** The workspace the turn ran in, as the runner saw it when the turn started. */
export type TurnEnvironment = {
  workspace?: string;
  agent?: string;
  agentVersion?: string;
  model?: string;
  effort?: string;
  /** Home directory shown as `~`. */
  folder?: string;
  repo?: string;
  branch?: string;
  commit?: string;
  /** The folder had uncommitted changes when the turn started. */
  dirty?: boolean;
  /** What the turn could reach beyond its folder: lent Mac folders, browser, screen, connectors. */
  reach?: string[];
};

/** What one computer-use step did: looked at an app or the screen, clicked, typed, pressed a key, scrolled, dragged, set or selected a value, or ran an element's own action. */
export type TurnComputerUseKind = 'look' | 'screen' | 'click' | 'type' | 'key' | 'scroll' | 'drag' | 'set' | 'select' | 'action';

/**
 * One step of a turn's computer use, in order: the app, its window's title at the time (the page), and what was done.
 * `role` and `label` name the element it was done to as the app's Accessibility tree names it (its title or
 * description, never its value); `key` is the key pressed, the scroll direction, the element action's name, or `right` or `double` for a click;
 * `chars` how many characters were typed, never what. `secure` marks a password field, whose length is not kept.
 */
export type TurnComputerUseStep = {
  app: string;
  kind: TurnComputerUseKind;
  window?: string;
  role?: string;
  label?: string;
  key?: string;
  chars?: number;
  secure?: boolean;
};

/**
 * What the turn did on the Mac's screen through computer use, counted when the turn ended: app snapshots (each with
 * a screenshot), actions, the person's answers to the first-use question, the apps used, who ended the screen
 * reach during the turn (`stop`: Stop in AgentSky, `escape`: Esc, `off`: the Computer use plugin was turned off),
 * and the first steps it took, in order.
 */
export type TurnComputerUse = {
  screenshots: number;
  actions: number;
  approvals?: number;
  denials?: number;
  apps?: string[];
  stoppedBy?: 'stop' | 'escape' | 'off';
  steps?: TurnComputerUseStep[];
};

/**
 * The record of one turn's run, stored as `run` on the person's message: who sent it from where, where it ran and
 * in what environment. Every surface writes the same shape, so a reader shows one line per turn wherever it ran.
 */
export type TurnRun = {
  origin: { surface: TurnSurface; actorId?: string };
  runner?: TurnRunner;
  environment?: TurnEnvironment;
  computerUse?: TurnComputerUse;
};

const TEXT_MAX = 200;
const REACH_MAX = 20;
const COUNT_MAX = 1_000_000;
const STOPPED_BY = ['stop', 'escape', 'off'];
const STEP_KINDS: TurnComputerUseKind[] = ['look', 'screen', 'click', 'type', 'key', 'scroll', 'drag', 'set', 'select', 'action'];
/** The most steps a run record keeps; a turn's later steps are counted in `actions` only. */
export const COMPUTER_USE_STEPS_MAX = 200;

function text(value: unknown, max = TEXT_MAX): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function defined<T extends Record<string, unknown>>(value: T): T | undefined {
  const entries = Object.entries(value).filter(([, field]) => field !== undefined);
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}

/** A home directory path with the home folder replaced by `~`, so a run record never names the person's account. */
export function redactHome(folder: string): string {
  return folder.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~').replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, '~');
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? Math.min(value, COUNT_MAX) : undefined;
}

function parseStep(value: unknown): TurnComputerUseStep | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const app = text(raw.app, 120);
  const kind = STEP_KINDS.find((entry) => entry === raw.kind);
  if (!app || !kind) return undefined;
  const secure = raw.secure === true || undefined;
  return {
    app,
    kind,
    ...defined({
      window: text(raw.window, 160),
      role: text(raw.role, 40),
      label: text(raw.label, 120),
      key: text(raw.key, 40),
      chars: secure ? undefined : count(raw.chars),
      secure,
    }),
  };
}

function parseComputerUse(value: unknown): TurnComputerUse | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const screenshots = count(raw.screenshots) ?? 0;
  const actions = count(raw.actions) ?? 0;
  const apps = Array.isArray(raw.apps)
    ? raw.apps.map((entry) => text(entry, 120)).filter((entry): entry is string => Boolean(entry)).slice(0, REACH_MAX)
    : undefined;
  const stoppedBy = STOPPED_BY.find((entry) => entry === raw.stoppedBy) as TurnComputerUse['stoppedBy'];
  const approvals = count(raw.approvals);
  const denials = count(raw.denials);
  const steps = Array.isArray(raw.steps)
    ? raw.steps.slice(0, COMPUTER_USE_STEPS_MAX).map(parseStep).filter((entry): entry is TurnComputerUseStep => Boolean(entry))
    : undefined;
  if (!screenshots && !actions && !approvals && !denials && !stoppedBy) return undefined;
  return {
    screenshots,
    actions,
    ...defined({approvals, denials, apps: apps?.length ? apps : undefined, stoppedBy, steps: steps?.length ? steps : undefined}),
  };
}

/** A run record read from untrusted metadata: unknown fields dropped, text capped, home folders redacted. */
export function parseTurnRun(value: unknown): TurnRun | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const origin = raw.origin as Record<string, unknown> | undefined;
  const surface = text(origin?.surface, 40);
  if (!surface) return undefined;
  const runnerRaw = raw.runner as Record<string, unknown> | undefined;
  const machine = text(runnerRaw?.machine, 80);
  const runner: TurnRunner | undefined =
    runnerRaw?.kind === 'mac' && machine
      ? { kind: 'mac', machine }
      : runnerRaw?.kind === 'cloud'
        ? defined({ kind: 'cloud' as const, provider: text(runnerRaw.provider, 40) }) ?? { kind: 'cloud' }
        : undefined;
  const env = raw.environment as Record<string, unknown> | undefined;
  const folder = text(env?.folder, 400);
  const reach = Array.isArray(env?.reach)
    ? env.reach.map((entry) => text(entry, 120)).filter((entry): entry is string => Boolean(entry)).slice(0, REACH_MAX)
    : undefined;
  const environment = env
    ? defined({
        workspace: text(env.workspace),
        agent: text(env.agent, 60),
        agentVersion: text(env.agentVersion, 60),
        model: text(env.model, 120),
        effort: text(env.effort, 20),
        folder: folder ? redactHome(folder) : undefined,
        repo: text(env.repo),
        branch: text(env.branch),
        commit: text(env.commit, 40),
        dirty: typeof env.dirty === 'boolean' ? env.dirty : undefined,
        reach: reach?.length ? reach : undefined,
      })
    : undefined;
  const computerUse = parseComputerUse(raw.computerUse);
  return {
    origin: defined({ surface, actorId: text(origin?.actorId, 80) }) as TurnRun['origin'],
    ...(runner ? { runner } : {}),
    ...(environment ? { environment } : {}),
    ...(computerUse ? { computerUse } : {}),
  };
}

function plural(value: number, word: string): string {
  return `${value} ${word}${value === 1 ? '' : 's'}`;
}

const STOPPED_LABELS: Record<NonNullable<TurnComputerUse['stoppedBy']>, string> = {
  stop: 'stopped with Stop',
  escape: 'stopped with Esc',
  off: 'stopped when computer use was turned off',
};

/** What a turn did on the Mac's screen, in one phrase: "2 screenshots, 3 actions in Notes · 1 app denied · stopped with Esc". */
export function computerUseLine(use: TurnComputerUse | undefined): string {
  if (!use) return '';
  const work = `${plural(use.screenshots, 'screenshot')}, ${plural(use.actions, 'action')}${use.apps?.length ? ` in ${use.apps.join(', ')}` : ''}`;
  return [
    work,
    use.approvals ? `${plural(use.approvals, 'app')} allowed` : '',
    use.denials ? `${plural(use.denials, 'app')} denied` : '',
    use.stoppedBy ? STOPPED_LABELS[use.stoppedBy] : '',
  ].filter(Boolean).join(' · ');
}

function quoted(step: TurnComputerUseStep): string {
  if (step.label && step.role) return `“${step.label}” ${step.role}`;
  if (step.label) return `“${step.label}”`;
  return step.role ? `a ${step.role}` : '';
}

const KEY_SYMBOLS: Record<string, string> = {super: '⌘', cmd: '⌘', command: '⌘', shift: '⇧', ctrl: '⌃', control: '⌃', alt: '⌥', option: '⌥'};

function keyName(chord: string): string {
  const parts = chord.split('+').map((part) => part.trim()).filter(Boolean);
  const symbols = parts.slice(0, -1).map((part) => KEY_SYMBOLS[part.toLowerCase()] ?? `${part}+`);
  const key = parts.at(-1) ?? chord;
  return `${symbols.join('')}${key.length === 1 ? key.toUpperCase() : key}`;
}

function actionName(name: string): string {
  return name.replace(/^AX/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** One step as a reader shows it, without saying what was typed: "Clicked “Send” button", "Typed 12 characters into “Subject” text field". */
export function computerUseStepLine(step: TurnComputerUseStep): string {
  const on = quoted(step);
  switch (step.kind) {
    case 'look': return 'Looked at the window';
    case 'screen': return 'Looked at the screen';
    case 'click': {
      const verb = step.key === 'right' ? 'Right-clicked' : step.key === 'double' ? 'Double-clicked' : 'Clicked';
      return on ? `${verb} ${on}` : `${verb} in the window`;
    }
    case 'type': {
      const what = step.secure ? 'a password' : step.chars !== undefined ? plural(step.chars, 'character') : 'text';
      return on ? `Typed ${what} into ${on}` : `Typed ${what}`;
    }
    case 'key': return `Pressed ${step.key ? keyName(step.key) : 'a key'}`;
    case 'scroll': return `Scrolled ${step.key ?? ''}${on ? ` in ${on}` : ''}`.replace(/ +/g, ' ').trim();
    case 'drag': return 'Dragged in the window';
    case 'set': return on ? `Changed ${on}` : 'Changed a value';
    case 'select': return on ? `Selected text in ${on}` : 'Selected text';
    case 'action': return `${step.key ? actionName(step.key) : 'Used'}${on ? ` on ${on}` : ''}`;
  }
}

/** A group of steps taken in one app window, in order: the app, its window's title, and each step's line. */
export type ComputerUsePlace = { app: string; window?: string; steps: string[] };

/**
 * A turn's computer-use steps grouped by the app window they were taken in, in order, so a reader lists which apps
 * and pages were used and what changed there. Looking is left out of a group that also changed something; a group
 * reached only by looking keeps one "Looked at" line. Empty when the record kept no steps.
 */
export function computerUsePlaces(use: TurnComputerUse | undefined): ComputerUsePlace[] {
  const places: Array<ComputerUsePlace & { looked: string[] }> = [];
  for (const step of use?.steps ?? []) {
    let place = places.at(-1);
    if (!place || place.app !== step.app || (step.window && place.window !== step.window)) {
      place = { app: step.app, ...(step.window ? { window: step.window } : {}), steps: [], looked: [] };
      places.push(place);
    }
    const line = computerUseStepLine(step);
    if (step.kind === 'look' || step.kind === 'screen') {
      if (!place.looked.includes(line)) place.looked.push(line);
    } else place.steps.push(line);
  }
  return places.map(({ looked, steps, ...place }) => ({ ...place, steps: steps.length ? steps : looked }));
}

/** How many of a turn's computer-use actions its record counted but did not keep as steps. */
export function computerUseUnlisted(use: TurnComputerUse | undefined): number {
  if (!use?.steps?.length) return 0;
  return Math.max(0, use.actions - use.steps.filter((step) => step.kind !== 'look' && step.kind !== 'screen').length);
}

const SURFACE_LABELS: Record<string, string> = {
  web: 'Web',
  mac: 'Mac app',
  phone: 'Phone',
  console: 'Console',
  share: 'Shared link',
  api: 'API',
  cli: 'sky CLI',
  mcp: 'MCP',
  routine: 'Routine',
  goal: 'Goal',
  slack: 'Slack',
  lark: 'Lark',
  telegram: 'Telegram',
  discord: 'Discord',
  whatsapp: 'WhatsApp',
  imessage: 'iMessage',
  wechat: 'WeChat',
};

/** The name a reader shows for the surface a turn was sent from. */
export function surfaceLabel(surface: TurnSurface): string {
  return SURFACE_LABELS[surface] ?? surface.charAt(0).toUpperCase() + surface.slice(1);
}

/** The name a reader shows for where a turn ran. */
export function runnerLabel(runner: TurnRunner | undefined): string | null {
  if (!runner) return null;
  return runner.kind === 'mac' ? runner.machine : 'Cloud';
}

/**
 * The one quiet line shown under a turn: where it ran, then the agent and model, then the folder and branch.
 * Empty parts are left out, so a turn with only an origin still reads cleanly.
 */
export function turnRunLine(run: TurnRun): string {
  const env = run.environment ?? {};
  const place = runnerLabel(run.runner);
  const engine = [env.agent, [env.model, env.effort].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  const where = env.folder ? `${env.folder}${env.branch ? ` ${env.branch}${env.commit ? `@${env.commit.slice(0, 7)}` : ''}` : ''}${env.dirty ? '*' : ''}` : '';
  return [place, engine, where].filter(Boolean).join(' · ');
}
