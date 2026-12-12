const SHORTCUTS = [
  ['Tabs', [
    ['Alt+0', 'Go to Files'],
    ['Alt+1 to Alt+9', 'Go to terminal 1 to 9'],
    ['Alt+Shift+Left / Right', 'Previous or next tab'],
    ['Alt+Shift+T', 'New terminal (in the current folder when on Files)'],
    ['Alt+Shift+W', 'Close terminal (press twice to confirm)'],
    ['Alt+Shift+R or F2', 'Rename the current terminal'],
    ['Double-click a tab', 'Rename it'],
    ['Middle-click a tab', 'Close it'],
    ['Drag a tab', 'Reorder tabs'],
  ]],
  ['Terminal', [
    ['Ctrl+Shift+F', 'Search the output'],
    ['Ctrl+C with a selection', 'Copy (without a selection it interrupts as usual)'],
    ['Ctrl+Shift+C / Ctrl+Shift+V', 'Copy and paste'],
    ['Ctrl+Alt+= / Ctrl+Alt+-', 'Larger or smaller text'],
    ['Ctrl+Alt+0', 'Reset text size'],
    ['Ctrl+wheel', 'Zoom text'],
    ['Click a link', 'Open a URL'],
    ['Ctrl+click a path', 'Reveal it in Files'],
    ['Enter on an exited terminal', 'Restart it in the same folder'],
  ]],
  ['Everywhere', [
    ['Alt+Shift+P or Ctrl+Shift+P', 'Command palette'],
    ['?', 'This help (outside text fields)'],
  ]],
  ['Files', [
    ['/', 'Focus the filter'],
    ['Backspace', 'Up one folder'],
    ['Left / Right in a preview', 'Previous or next file'],
    ['Esc', 'Close dialogs, clear selection'],
  ]],
];

function score(query, text) {
  if (!query) return 1;
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  const at = t.indexOf(q);
  if (at !== -1) return 100 - at;
  let i = 0;
  let gaps = 0;
  for (const ch of q) {
    const next = t.indexOf(ch, i);
    if (next === -1) return 0;
    gaps += next - i;
    i = next + 1;
  }
  return Math.max(1, 50 - gaps);
}

export function createOverlays(root) {
  let restoreFocus = null;
  let current = null;

  function open(node, onClose) {
    close();
    restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root.replaceChildren(node);
    root.dataset.open = 'true';
    current = { onClose };
  }

  function close() {
    if (!current) return;
    const c = current;
    current = null;
    root.dataset.open = 'false';
    root.replaceChildren();
    if (c.onClose) c.onClose();
    const target = restoreFocus;
    restoreFocus = null;
    if (target && document.contains(target)) target.focus();
  }

  root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });

  function palette(getItems) {
    const items = getItems();
    const box = document.createElement('div');
    box.className = 'pal';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Command palette');
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Type a command, tab or folder';
    input.setAttribute('aria-label', 'Command');
    input.spellcheck = false;
    const list = document.createElement('ul');
    list.setAttribute('role', 'listbox');
    box.append(input, list);
    let shown = [];
    let sel = 0;

    function paint() {
      const q = input.value.trim();
      shown = items
        .map((it) => ({ it, s: score(q, it.group + ' ' + it.label) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.it);
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      list.replaceChildren();
      if (!shown.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = 'No matching commands';
        list.append(empty);
        return;
      }
      shown.forEach((it, i) => {
        const li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', String(i === sel));
        const left = document.createElement('span');
        const g = document.createElement('span');
        g.className = 'group';
        g.textContent = it.group;
        left.append(g, it.label);
        li.append(left);
        if (it.hint) {
          const h = document.createElement('span');
          h.className = 'hint';
          h.textContent = it.hint;
          li.append(h);
        }
        li.addEventListener('mousemove', () => { if (sel !== i) { sel = i; mark(); } });
        li.addEventListener('click', () => run(it));
        list.append(li);
      });
    }

    function mark() {
      [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === sel)));
      const li = list.children[sel];
      if (li && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' });
    }

    function run(it) {
      close();
      requestAnimationFrame(() => it.run());
    }

    input.addEventListener('input', () => { sel = 0; paint(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown[sel]) run(shown[sel]); }
    });
    open(box);
    paint();
    input.focus();
  }

  function help() {
    const box = document.createElement('div');
    box.className = 'help';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Keyboard shortcuts');
    box.tabIndex = -1;
    const h2 = document.createElement('h2');
    h2.textContent = 'Keyboard shortcuts';
    box.append(h2);
    for (const [title, rows] of SHORTCUTS) {
      const h3 = document.createElement('h3');
      h3.textContent = title;
      const dl = document.createElement('dl');
      for (const [keys, what] of rows) {
        const dt = document.createElement('dt');
        dt.textContent = keys;
        const dd = document.createElement('dd');
        dd.textContent = what;
        dl.append(dt, dd);
      }
      box.append(h3, dl);
    }
    const foot = document.createElement('footer');
    foot.textContent = 'Press Esc to close. On Mac, Alt is Option.';
    box.append(foot);
    open(box);
    box.focus();
  }

  return { palette, help, close, isOpen: () => !!current };
}
