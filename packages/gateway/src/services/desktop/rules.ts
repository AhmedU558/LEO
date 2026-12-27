/**
 * What LEO may do in the user's apps: free, ask first, or never.
 *
 * Pure decisions about a control, some text or a shortcut. desktop.ts asks the
 * app what a control really is before it calls these; the model's own words
 * about it are never used.
 */

import { PAY, RISKY, SENSITIVE_FIELD } from '../mcp/chrome-guard.js';
import { hasHiddenCharacters } from '../pc/ask.js';
import { isSecretPath } from '../pc/folders.js';

export interface Control {
  id?: string;
  role: string;
  name: string;
  value?: string;
  state?: string;
  can: string[];
  disabled?: boolean;
  focused?: boolean;
  selected?: boolean;
  password?: boolean;
}

export interface AppWindow {
  handle: number;
  pid: number;
  title: string;
  minimized: boolean;
  exe: string;
  path: string;
  about: string;
}

const FRAME_ROLES = new Set(['Window', 'Pane', 'TitleBar', 'MenuBar']);
const FRAME_NAMES = /^(system|minimi[sz]e|maximi[sz]e|restore|close)\b/i;

/** False when Windows only knows the window's frame, because the app draws its own buttons. */
export const showsControls = (controls: Control[]) =>
  controls.some(
    (c) => c.can.length > 0 && !FRAME_ROLES.has(c.role) && !FRAME_NAMES.test(c.name.trim())
  );

export type Verdict = { kind: 'free' } | { kind: 'ask' | 'refuse'; why: string };

const FREE: Verdict = { kind: 'free' };
const ask = (why: string): Verdict => ({ kind: 'ask', why });
const refuse = (why: string): Verdict => ({ kind: 'refuse', why });

const BLOCKED: Array<[RegExp, string]> = [
  [
    /^(chrome|msedge|firefox|brave|opera|vivaldi|arc|iexplore|tor|comet|librewolf|waterfox|chromium)$/i,
    'Websites go through the Chrome tools, which have their own rules.',
  ],
  [
    /^(cmd|powershell|powershell_ise|pwsh|windowsterminal|wt|openconsole|conhost|bash|sh|mintty|git-bash|wsl|wslhost|ubuntu|debian|putty|alacritty|wezterm-gui|hyper|tabby|warp|python\w*|py|node|deno|bun|ruby|irb|perl|php|wscript|cscript|mshta)$/i,
    'Commands go through the command tool, where the user sees each one.',
  ],
  [
    /^(code|code - insiders|cursor|windsurf|antigravity|devenv|idea64|pycharm64|webstorm64|rider64|clion64|goland64|phpstorm64|studio64|zed|sublime_text|notepad\+\+)$/i,
    'Code editors can run programs, so LEO does not use them.',
  ],
  [
    /^(claude|chatgpt|codex|ownpilot|leo)$/i,
    'LEO does not use other AI assistants or approve its own requests.',
  ],
  [
    /^(explorer)$/i,
    'Files go through the file tools, where deleting uses the Recycle Bin and asks first.',
  ],
  [
    /^(1password|bitwarden|keepass|keepassxc|lastpass|dashlane|nordpass|protonpass|proton pass|roboform|enpass|keeper\w*|authy\w*|credentialuibroker|exodus|electrum|ledger\w*|metamask|trezor\w*|binance|coinbase)$/i,
    'LEO does not use password managers, sign-in prompts or wallets.',
  ],
  [
    /^(regedit|mmc|taskmgr|gpedit|secpol|services|consent|sechealthui|securityhealth\w*|msconfig|systempropertiesadvanced|useraccountcontrolsettings|procexp\w*|procmon\w*|msmpeng|avast\w*|avg\w*|mbam\w*|malwarebytes)$/i,
    'LEO does not change security or system administration settings.',
  ],
  [
    /^(mstsc|anydesk|teamviewer\w*|rustdesk|parsec\w*|vmware\w*|virtualbox\w*|vmconnect|vncviewer)$/i,
    'LEO cannot check what happens on another computer, so it does not use remote desktops.',
  ],
];

/** Why LEO does not use this program at all, or null. */
export function blockedProgram(exe: string, path: string): string | null {
  // Windows hides the path of programs that run as administrator.
  if (!exe || !path) return 'That program runs with administrator rights or cannot be identified.';
  return BLOCKED.find(([pattern]) => pattern.test(exe))?.[1] ?? null;
}

const BLOCKED_ENTRY =
  /\b(uninstall|remove|command prompt|powershell|terminal|git (bash|cmd)|registry editor|task manager|windows security|local security|services|system configuration|run|administrative tools|recovery drive|remote desktop)\b/i;

/** The same for a Start menu entry, before it is opened. */
export function blockedEntry(name: string, id: string): string | null {
  if (BLOCKED_ENTRY.test(name)) return 'LEO does not open that from the Start menu.';
  if (/^https?:/i.test(id) || /\.(url|bat|cmd|ps1|vbs|js|msc|reg)$/i.test(id)) {
    return 'LEO only opens apps, not scripts or web links.';
  }
  const exe = /([^\\/]+)\.exe$/i.exec(id)?.[1] ?? name;
  return BLOCKED.find(([pattern]) => pattern.test(exe) || pattern.test(name))?.[1] ?? null;
}

/** In an app these lead to paying, unlike on a website. */
const PLAN =
  /\b(subscribe|upgrade|(join|get|go|try) (pro|premium|plus)|(free|start) trial|checkout)\b/i;
const RISKY_HERE =
  /\b(save|export|overwrite|replace|discard|don.?t save|erase|clear all|empty (the )?(trash|bin|recycle bin)|reset|restore|uninstall|install|share|upload|print|reply|call|schedule|run|shut ?down|restart|sign ?in|log ?in)\b/i;
const CONFIRM = /^&?(yes|ok|okay|continue|proceed|apply|done|finish|next)\b/i;
const SECURITY =
  /windows security|firewall|virus|defender|threat protection|smart app control|sign-in options|bitlocker|device encryption|developer mode|for developers|remote desktop|passkey|tamper/i;
/** In these, Enter sends the message. */
const MESSAGING =
  /^(whatsapp\w*|telegram|discord|slack|teams|ms-teams|messenger|signal|skype|wechat|viber|line|zoom|element|thunderbird|outlook|olk|hxoutlook)$/i;
export const TEXT_ROLES = new Set(['Edit', 'Document']);
const PRESSES = new Set(['Button', 'SplitButton', 'MenuItem', 'Hyperlink', 'CheckBox']);

const isRisky = (text: string) => RISKY.test(text) || RISKY_HERE.test(text);

export function judgeClick(control: Control, around: Control[], app: AppWindow): Verdict {
  const name = control.name.trim();
  if (PAY.test(name) || PLAN.test(name))
    return refuse('LEO does not make payments. The user can do that step.');
  if (app.exe.toLowerCase() === 'systemsettings') {
    if ([name, app.title, ...around.map((c) => c.name)].some((text) => SECURITY.test(text))) {
      return refuse('LEO does not change security settings.');
    }
    // Moving between pages is free; everything else changes the PC.
    return control.can.includes('select') ? FREE : ask('This changes a Windows setting.');
  }
  // A list row named "Send report" only selects that row.
  if (control.can.includes('select') && !control.can.includes('press')) return FREE;
  if (TEXT_ROLES.has(control.role)) return FREE;
  if (isRisky(name)) return ask(`“${name}” may change, send or delete something.`);
  if (CONFIRM.test(name)) {
    const question = around.find((c) => c.role === 'Text' && isRisky(c.name));
    if (question) return ask(`The app asks: ${question.name.trim().slice(0, 300)}`);
  }
  if (!name && !control.can.includes('expand')) return ask('That button has no name.');
  return FREE;
}

/**
 * A spot in a picture. `label` is what the model says is there, the only thing to go by in an app
 * that draws its own buttons. When Windows does know the control, the stricter answer counts.
 */
export function judgeSpot(label: string, real: Control, app: AppWindow): Verdict {
  if (!label.trim()) return refuse('Say in label what is at that spot.');
  if (real.password || SENSITIVE_FIELD.test(label)) {
    return refuse('LEO does not use boxes for passwords, codes or card and account numbers.');
  }
  const said = judgeClick({ role: 'Button', name: label, can: ['press'] }, [], app);
  if (said.kind !== 'free' || !real.can.length) return said;
  return judgeClick(real, [], app);
}

function judgeEnter(focused: Control | null, around: Control[], app: AppWindow): Verdict {
  if (!focused || !showsControls(around)) return ask('LEO cannot tell what Enter does here.');
  if (PRESSES.has(focused.role)) return judgeClick(focused, around, app);
  if (MESSAGING.test(app.exe)) return ask('Enter sends the message in this app.');
  const button = around.find(
    (c) =>
      c.role === 'Button' && !c.disabled && /\b(send|post|publish|submit|reply)\b/i.test(c.name)
  );
  if (button) return ask(`Enter may press “${button.name.trim()}”.`);
  // Enter presses a dialog's main button.
  const main = around.find((c) => c.role === 'Button' && !c.disabled && CONFIRM.test(c.name));
  return main ? judgeClick(main, around, app) : FREE;
}

export function judgeType(
  field: Control | null,
  text: string,
  around: Control[],
  app: AppWindow
): Verdict {
  if (field?.password || SENSITIVE_FIELD.test(field?.name ?? '')) {
    return refuse('LEO does not fill in passwords, codes or card and account numbers.');
  }
  // A file dialog's address bar runs whatever is typed in it.
  if (/^address\b/i.test(field?.name ?? '')) return refuse('LEO does not use address bars.');
  if (hasHiddenCharacters(text)) return refuse('That text contains hidden characters.');
  if (isSecretPath(text.trim())) return refuse('LEO does not open password or key files.');
  // A space or a new line presses the button the cursor is on.
  if (field && PRESSES.has(field.role) && /[ \n]/.test(text)) return judgeClick(field, around, app);
  if (text.includes('\n') && field?.role !== 'Document') return judgeEnter(field, around, app);
  return FREE;
}

const NAMED: Record<string, number> = {
  enter: 0x0d,
  tab: 0x09,
  esc: 0x1b,
  escape: 0x1b,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  insert: 0x2d,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  '+': 0xbb,
  '-': 0xbd,
  ',': 0xbc,
  '.': 0xbe,
  '[': 0xdb,
  ']': 0xdd,
};
const MODIFIERS: Record<string, number> = { ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12 };

/** "Ctrl+Shift+S" as key codes, or null when it is not a shortcut LEO can press. */
export function parseKeys(keys: string): { codes: number[]; name: string } | null {
  const parts = keys
    .trim()
    .toLowerCase()
    .replace(/\+\+$/, '+plus')
    .split('+')
    .map((part) => (part.trim() === 'plus' ? '+' : part.trim()));
  const last = parts.pop() ?? '';
  const mods = [...new Set(parts.map((p) => (p === 'control' ? 'ctrl' : p)))].sort();
  if (mods.some((m) => !(m in MODIFIERS))) return null;
  const fn = /^f([1-9]|1[0-2])$/.exec(last);
  const code = /^[a-z0-9]$/.test(last)
    ? last.toUpperCase().charCodeAt(0)
    : fn
      ? 0x6f + Number(fn[1])
      : NAMED[last];
  if (code === undefined) return null;
  return {
    codes: [...mods.map((m) => MODIFIERS[m]!), code],
    name: [...mods, last === 'escape' ? 'esc' : last].join('+'),
  };
}

/** Leave the app, open Windows menus, or open the macro editor. */
const NEVER_KEYS = /^(alt\+(tab|esc|f11|shift\+tab)|ctrl\+(shift\+)?esc|alt\+ctrl\+delete)$/;
const ASK_KEYS: Array<[RegExp, string]> = [
  [/^ctrl\+(shift\+)?s$/, 'This saves over the file.'],
  [/^ctrl\+p$/, 'This prints.'],
  [/^ctrl\+(shift\+)?enter$/, 'This often sends or submits.'],
  [/^alt\+s$/, 'This sends the message in some apps.'],
];

export function judgeKeys(
  name: string,
  focused: Control | null,
  around: Control[],
  app: AppWindow
): Verdict {
  if (NEVER_KEYS.test(name)) return refuse('That shortcut leaves the app.');
  const known = ASK_KEYS.find(([pattern]) => pattern.test(name));
  if (known) return ask(known[1]);
  const plain = name.split('+').pop();
  if (plain === 'enter' || (plain === 'space' && focused && PRESSES.has(focused.role))) {
    return judgeEnter(focused, around, app);
  }
  if (plain === 'delete' && !(focused && TEXT_ROLES.has(focused.role))) {
    return ask('This may delete what is selected.');
  }
  return FREE;
}
