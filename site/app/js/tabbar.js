const ICONS = {
  close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  plus: '<svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>',
  search: '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/></svg>',
  palette: '<svg viewBox="0 0 16 16"><path d="M3 4.5l4 3.5-4 3.5M8.5 12h4.5"/></svg>',
  up: '<svg viewBox="0 0 16 16"><path d="M3.5 10l4.5-4.5 4.5 4.5"/></svg>',
  down: '<svg viewBox="0 0 16 16"><path d="M3.5 6l4.5 4.5L12.5 6"/></svg>',
};

export function icon(name) {
  const span = document.createElement('span');
  span.style.display = 'inline-flex';
  span.innerHTML = ICONS[name];
  return span;
}

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids) if (kid) node.append(kid);
  return node;
}

export function createTabbar({ tabbar, tools, handlers }) {
  let renaming = null;
  let pending = null;
  let dragId = null;
  let model = null;

  const toolButtons = {
    search: el('button', { type: 'button', class: 'tool-btn', 'aria-label': 'Search terminal output', title: 'Search output (Ctrl+Shift+F)', hidden: true, onclick: () => handlers.onSearch() }, icon('search')),
    smaller: el('button', { type: 'button', class: 'tool-btn tool-text', 'aria-label': 'Smaller terminal text', title: 'Smaller text (Ctrl+Alt+-)', hidden: true, 'data-wide': '', text: 'A-', onclick: () => handlers.onFont(-1) }),
    larger: el('button', { type: 'button', class: 'tool-btn tool-text', 'aria-label': 'Larger terminal text', title: 'Larger text (Ctrl+Alt+=)', hidden: true, 'data-wide': '', text: 'A+', onclick: () => handlers.onFont(1) }),
    theme: el('button', { type: 'button', class: 'tool-btn tool-text', 'data-wide': '', onclick: () => handlers.onTheme() }),
    palette: el('button', { type: 'button', class: 'tool-btn', 'aria-label': 'Open command palette', title: 'Commands (Alt+Shift+P)', onclick: () => handlers.onPalette() }, icon('palette')),
    help: el('button', { type: 'button', class: 'tool-btn tool-text', 'data-wide': '', 'aria-label': 'Keyboard shortcuts', title: 'Keyboard shortcuts (?)', text: '?', onclick: () => handlers.onHelp() }),
  };
  tools.replaceChildren(...Object.values(toolButtons));

  tabbar.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement) || !t.matches('[role=tab]')) return;
    const tabs = [...tabbar.querySelectorAll('[role=tab]')];
    const i = tabs.indexOf(t);
    let next = null;
    if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
    else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
    else if (e.key === 'Home') next = tabs[0];
    else if (e.key === 'End') next = tabs[tabs.length - 1];
    else if (e.key === 'F2' && t.dataset.tab !== 'files') { e.preventDefault(); startRename(t.dataset.tab); return; }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && t.dataset.tab !== 'files') { e.preventDefault(); handlers.onClose(t.dataset.tab); return; }
    if (next) { e.preventDefault(); next.focus(); }
  });

  function startRename(id) {
    if (!model || renaming) return;
    const tab = model.tabs.find((x) => x.id === id);
    if (!tab) return;
    renaming = id;
    const group = tabbar.querySelector('.tab-group[data-id="' + id + '"]');
    if (!group) { renaming = null; return; }
    const input = el('input', { type: 'text', class: 'tab-rename', value: tab.label, 'aria-label': 'Rename ' + tab.label, maxlength: '40', spellcheck: 'false' });
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      renaming = null;
      const v = input.value.trim();
      if (commit && v && v !== tab.label) handlers.onRename(id, v);
      const m = pending || model;
      pending = null;
      render(m);
      handlers.onRenameDone(id);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    const btn = group.querySelector('.tab-btn');
    btn.replaceWith(input);
    input.focus();
    input.select();
  }

  function dropIndex(ids, target, after) {
    const rest = ids.filter((x) => x !== dragId);
    const at = rest.indexOf(target);
    rest.splice(after ? at + 1 : at, 0, dragId);
    return rest;
  }

  function clearDrop() {
    for (const g of tabbar.querySelectorAll('[data-drop]')) g.removeAttribute('data-drop');
  }

  function tabGroup(tab, active) {
    const selected = tab.id === active;
    const btn = el('button', {
      type: 'button', role: 'tab', class: 'tab-btn',
      'aria-selected': String(selected), 'aria-controls': 'pane-' + tab.id,
      tabindex: selected ? '0' : '-1', 'data-tab': tab.id,
      'aria-label': tab.label + ', ' + tab.statusText,
      title: tab.label + ' · ' + tab.statusText + (tab.detail ? ' · ' + tab.detail : '') + ' (double-click to rename)',
      onclick: () => handlers.onSelect(tab.id),
      ondblclick: () => startRename(tab.id),
    },
      el('span', { class: 'tab-dot', 'data-status': tab.status, 'aria-hidden': 'true' }),
      el('span', { class: 'tab-label', text: tab.label }),
      el('span', { class: 'tab-unread', 'aria-hidden': 'true' }));
    const close = el('button', {
      type: 'button', class: 'tab-close', tabindex: '-1', 'data-armed': tab.armed ? 'true' : 'false',
      'aria-label': tab.armed ? 'Confirm close ' + tab.label : 'Close ' + tab.label,
      title: tab.armed ? 'Click again to close' : 'Close terminal',
      onclick: (e) => { e.stopPropagation(); handlers.onClose(tab.id); },
    });
    if (tab.armed) close.textContent = 'close?'; else close.append(icon('close'));
    const group = el('span', {
      class: 'tab-group', role: 'presentation', draggable: 'true',
      'data-id': tab.id, 'data-active': String(selected), 'data-unread': String(!!tab.unread),
    }, btn, close);
    group.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    group.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); handlers.onClose(tab.id); } });
    group.addEventListener('dragstart', (e) => {
      dragId = tab.id;
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', tab.id); } catch {}
      group.dataset.dragging = 'true';
    });
    group.addEventListener('dragend', () => { dragId = null; group.removeAttribute('data-dragging'); clearDrop(); });
    group.addEventListener('dragover', (e) => {
      if (!dragId || dragId === tab.id) return;
      e.preventDefault();
      const r = group.getBoundingClientRect();
      clearDrop();
      group.dataset.drop = e.clientX > r.left + r.width / 2 ? 'after' : 'before';
    });
    group.addEventListener('dragleave', (e) => { if (!group.contains(e.relatedTarget)) group.removeAttribute('data-drop'); });
    group.addEventListener('drop', (e) => {
      if (!dragId || dragId === tab.id) return;
      e.preventDefault();
      const after = group.dataset.drop === 'after';
      clearDrop();
      handlers.onReorder(dropIndex(model.tabs.map((x) => x.id), tab.id, after));
    });
    return group;
  }

  function render(next) {
    model = next;
    if (renaming) { pending = next; return; }
    const focusedTab = document.activeElement instanceof HTMLElement && tabbar.contains(document.activeElement)
      ? document.activeElement.dataset.tab || null : null;
    const filesSelected = model.active === 'files';
    const files = el('span', { class: 'tab-group', role: 'presentation', 'data-id': 'files', 'data-active': String(filesSelected), 'data-unread': 'false' },
      el('button', {
        type: 'button', role: 'tab', class: 'tab-btn', 'data-tab': 'files',
        'aria-selected': String(filesSelected), 'aria-controls': 'files-root', tabindex: filesSelected ? '0' : '-1',
        title: 'Files (Alt+0)', onclick: () => handlers.onSelect('files'),
      }, el('span', { class: 'tab-label', text: 'Files' })));
    const items = [files, ...model.tabs.map((t) => tabGroup(t, model.active))];
    if (model.enabled) {
      items.push(el('button', { type: 'button', class: 'tab-new', 'aria-label': 'New terminal', title: 'New terminal (Alt+Shift+T)', onclick: () => handlers.onNew() }, icon('plus')));
    }
    items.push(el('span', { class: 'tab-note', role: 'status', text: model.note || '' }));
    tabbar.replaceChildren(...items);
    toolButtons.search.hidden = !model.onTerminal;
    toolButtons.smaller.hidden = !model.onTerminal;
    toolButtons.larger.hidden = !model.onTerminal;
    toolButtons.theme.textContent = 'Theme: ' + model.themeMode;
    toolButtons.theme.title = 'Theme: ' + model.themeMode + ' (click to change)';
    toolButtons.theme.setAttribute('aria-label', 'Theme ' + model.themeMode + ', click to change');
    const activeBtn = tabbar.querySelector('[aria-selected="true"]');
    if (activeBtn) activeBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focusedTab) {
      const again = tabbar.querySelector('[data-tab="' + focusedTab + '"]');
      if (again) again.focus();
    }
  }

  return { render, startRename };
}
