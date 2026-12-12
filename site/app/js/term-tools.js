import { icon } from './tabbar.js';

const URL_RE = /https?:\/\/[^\s<>"'`]+/g;
const PATH_RE = /(?<![\w/.:~-])\/[\w.@%+=,~-]+(?:\/[\w.@%+=,~-]+)+/g;
const TRAIL_RE = /[.,;:!?)\]}'"]+$/;

function scan(re, text, kind) {
  const out = [];
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    let value = m[0];
    if (kind === 'url') {
      const trimmed = value.replace(TRAIL_RE, '');
      const opens = (trimmed.match(/\(/g) || []).length;
      const closes = (trimmed.match(/\)/g) || []).length;
      value = opens > closes && value.endsWith(')') ? value.slice(0, trimmed.length + 1) : trimmed;
    } else {
      value = value.replace(TRAIL_RE, '');
    }
    if (value.length > 1) out.push({ index: m.index, value });
  }
  return out;
}

export function installLinks(term, { onPath }) {
  return term.registerLinkProvider({
    provideLinks(y, callback) {
      const line = term.buffer.active.getLine(y - 1);
      if (!line) { callback(undefined); return; }
      const text = line.translateToString(false);
      const urls = scan(URL_RE, text, 'url');
      const links = urls.map((u) => ({
        range: { start: { x: u.index + 1, y }, end: { x: u.index + u.value.length, y } },
        text: u.value,
        activate: (_e, t) => { window.open(t, '_blank', 'noopener,noreferrer'); },
      }));
      const covered = (i) => urls.some((u) => i >= u.index && i < u.index + u.value.length);
      for (const p of scan(PATH_RE, text, 'path')) {
        if (covered(p.index)) continue;
        links.push({
          range: { start: { x: p.index + 1, y }, end: { x: p.index + p.value.length, y } },
          text: p.value,
          activate: (e, t) => { if (e.ctrlKey || e.metaKey) onPath(t); },
        });
      }
      callback(links.length ? links : undefined);
    },
  });
}

function button(label, name, onclick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.append(icon(name));
  b.addEventListener('click', onclick);
  return b;
}

export function createSearch(term, mount) {
  const root = document.createElement('div');
  root.className = 'term-search';
  root.hidden = true;
  root.setAttribute('role', 'search');
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Search output';
  input.setAttribute('aria-label', 'Search terminal output');
  input.spellcheck = false;
  const count = document.createElement('span');
  count.className = 'count';
  count.setAttribute('role', 'status');
  let matches = [];
  let at = -1;

  function collect(query) {
    matches = [];
    if (!query) return;
    const needle = query.toLowerCase();
    const buf = term.buffer.active;
    for (let y = 0; y < buf.length; y += 1) {
      const line = buf.getLine(y);
      if (!line) continue;
      const text = line.translateToString(true).toLowerCase();
      let i = text.indexOf(needle);
      while (i !== -1) {
        matches.push({ y, x: i, len: needle.length });
        i = text.indexOf(needle, i + needle.length);
      }
    }
  }

  function go(i) {
    if (!matches.length) { at = -1; count.textContent = input.value ? 'none' : ''; term.clearSelection(); return; }
    at = (i + matches.length) % matches.length;
    const m = matches[at];
    term.select(m.x, m.y, m.len);
    term.scrollToLine(Math.max(0, m.y - Math.floor(term.rows / 2)));
    count.textContent = (at + 1) + '/' + matches.length;
  }

  function run() {
    collect(input.value);
    go(matches.length - 1);
  }

  function close() {
    if (root.hidden) return;
    root.hidden = true;
    term.clearSelection();
    term.focus();
  }

  input.addEventListener('input', run);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? at - 1 : at + 1); }
  });
  root.append(input, count,
    button('Previous match', 'up', () => go(at - 1)),
    button('Next match', 'down', () => go(at + 1)),
    button('Close search', 'close', close));
  mount.append(root);

  return {
    open() {
      const sel = term.getSelection();
      root.hidden = false;
      if (sel && !sel.includes('\n') && sel.length < 80) input.value = sel;
      input.focus();
      input.select();
      if (input.value) run();
    },
    close,
    isOpen: () => !root.hidden,
  };
}
