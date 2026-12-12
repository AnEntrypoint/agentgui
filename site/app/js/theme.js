const KEY = 'agentgui.theme';
const MODES = ['auto', 'light', 'dark'];
const listeners = new Set();
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

const DARK = {
  background: '#0b0e14', foreground: '#d5d8de', cursor: '#d5d8de', cursorAccent: '#0b0e14',
  selectionBackground: '#2f4a7a', selectionInactiveBackground: '#26354f',
  black: '#1c2128', red: '#ff7b72', green: '#3fb950', yellow: '#d29922', blue: '#58a6ff', magenta: '#bc8cff', cyan: '#39c5cf', white: '#b1bac4',
  brightBlack: '#6e7681', brightRed: '#ffa198', brightGreen: '#56d364', brightYellow: '#e3b341', brightBlue: '#79c0ff', brightMagenta: '#d2a8ff', brightCyan: '#56d4dd', brightWhite: '#f0f3f6',
};

const LIGHT = {
  background: '#ffffff', foreground: '#1f2328', cursor: '#1f2328', cursorAccent: '#ffffff',
  selectionBackground: '#b6d6ff', selectionInactiveBackground: '#dbe8f7',
  black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#7d4e00', blue: '#0550ae', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781',
  brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01', brightBlue: '#0969da', brightMagenta: '#6639ba', brightCyan: '#3192aa', brightWhite: '#8c959f',
};

function read() {
  try {
    const v = localStorage.getItem(KEY);
    return MODES.includes(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

let mode = read();

export function themeMode() {
  return mode;
}

export function resolvedTheme() {
  if (mode === 'auto') return media && media.matches ? 'dark' : 'light';
  return mode;
}

export function terminalTheme() {
  return resolvedTheme() === 'dark' ? DARK : LIGHT;
}

export function applyTheme() {
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.setProperty('--term-bg', terminalTheme().background);
  for (const fn of listeners) fn();
}

export function setThemeMode(next) {
  mode = MODES.includes(next) ? next : 'auto';
  try { localStorage.setItem(KEY, mode); } catch {}
  applyTheme();
}

export function cycleThemeMode() {
  setThemeMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]);
  return mode;
}

export function onThemeChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

if (media) media.addEventListener('change', () => { if (mode === 'auto') applyTheme(); });
