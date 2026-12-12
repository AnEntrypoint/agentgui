import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import * as B from './backend.js';
import { createTabbar } from './tabbar.js';
import { installLinks, createSearch } from './term-tools.js';
import { terminalTheme, onThemeChange, themeMode } from './theme.js';
import { copyText, readClipboard } from './clipboard.js';

const STORE_KEY = 'agentgui.terminals';
const NAMES_KEY = 'agentgui.terminal-names';
const PREFS_KEY = 'agentgui.term';
const MAX_BACKOFF_MS = 8000;
const QUIET_AFTER_OPEN_MS = 700;
const ARM_MS = 3000;
const FONT_MIN = 9;
const FONT_MAX = 30;
const FONT_DEFAULT = 14;
const encoder = new TextEncoder();

function readJson(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

function readStore() {
  const v = readJson(STORE_KEY, []);
  return Array.isArray(v) ? v.filter((s) => typeof s === 'string') : [];
}

function readNames() {
  const v = readJson(NAMES_KEY, {});
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function clampFont(n) {
  return Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(n)));
}

function mk(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createTerminals({ base, tabbar, tools, host, filesRoot, onSelect, announce, notify, onOpenPath, handlers }) {
  const tabs = new Map();
  let order = [];
  let names = readNames();
  let fontSize = clampFont(Number((readJson(PREFS_KEY, {}) || {}).fontSize) || FONT_DEFAULT);
  let enabled = false;
  let active = 'files';
  let note = '';
  let flash = '';
  let flashTimer = null;
  let busy = false;
  let restoring = null;
  let wheelAcc = 0;

  const bar = createTabbar({
    tabbar, tools,
    handlers: {
      onSelect: (id) => onSelect(id),
      onClose: (id) => requestClose(id),
      onNew: () => { newTerminal({ focus: true }); },
      onRename: (id, name) => rename(id, name),
      onRenameDone: (id) => { const t = tabs.get(id); if (t && id === active) t.term.focus(); },
      onReorder: (ids) => reorder(ids),
      onSearch: () => openSearch(),
      onFont: (d) => adjustFont(d),
      onTheme: () => handlers.onTheme(),
      onPalette: () => handlers.onPalette(),
      onHelp: () => handlers.onHelp(),
    },
  });

  function nextLabel() {
    const used = new Set([...tabs.values()].map((t) => t.label));
    let n = 1;
    while (used.has('Terminal ' + n)) n += 1;
    return 'Terminal ' + n;
  }

  function statusText(tab) {
    if (tab.status !== 'exited') return tab.status;
    return tab.exitCode === null ? 'closed' : 'exited ' + tab.exitCode;
  }

  function persist() {
    writeJson(STORE_KEY, order.slice());
    const keep = {};
    for (const sid of order) if (names[sid]) keep[sid] = names[sid];
    names = keep;
    writeJson(NAMES_KEY, names);
  }

  function isSeen(tab) {
    return active === tab.sid && document.visibilityState === 'visible';
  }

  function updateTitle() {
    const tab = tabs.get(active);
    const unread = [...tabs.values()].filter((t) => t.unread).length;
    const here = tab ? (tab.title || tab.label) : 'Files';
    document.title = (unread ? '(' + unread + ') ' : '') + here + ' · agentgui';
  }

  function renderTabs() {
    bar.render({
      active,
      enabled,
      note: flash || note,
      onTerminal: active !== 'files' && tabs.has(active),
      themeMode: themeMode(),
      tabs: order.filter((sid) => tabs.has(sid)).map((sid) => {
        const t = tabs.get(sid);
        return { id: sid, label: t.label, status: t.status, statusText: statusText(t), unread: t.unread, armed: t.armed, detail: t.title };
      }),
    });
    updateTitle();
  }

  function flashNote(text) {
    flash = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flash = ''; renderTabs(); }, 1600);
    renderTabs();
  }

  function sendBytes(tab, data) {
    if (tab.ws && tab.ws.readyState === 1) tab.ws.send(encoder.encode(data));
  }

  function sendData(tab, data) {
    if (tab.ctrl && data.length === 1) {
      const code = data.toUpperCase().charCodeAt(0);
      if (code >= 64 && code <= 95) data = String.fromCharCode(code - 64);
      tab.ctrl = false;
      syncKeybar(tab);
    }
    sendBytes(tab, data);
  }

  function syncKeybar(tab) {
    const b = tab.keybar.querySelector('[data-key="ctrl"]');
    if (b) b.setAttribute('aria-pressed', String(!!tab.ctrl));
  }

  function buildKeybar(tab) {
    const arrow = (final) => () => '\x1b' + (tab.term.modes && tab.term.modes.applicationCursorKeysMode ? 'O' : '[') + final;
    const keys = [
      ['Esc', () => '\x1b'], ['Tab', () => '\t'], ['Ctrl', null],
      ['Up', arrow('A')], ['Down', arrow('B')], ['Left', arrow('D')], ['Right', arrow('C')],
      ['|', () => '|'], ['~', () => '~'], ['/', () => '/'], ['-', () => '-'], ['Paste', null],
    ];
    for (const [label, seq] of keys) {
      const b = mk('button', '', label);
      b.type = 'button';
      b.dataset.key = label.toLowerCase();
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', async () => {
        if (label === 'Ctrl') {
          tab.ctrl = !tab.ctrl;
          syncKeybar(tab);
        } else if (label === 'Paste') {
          const text = await readClipboard();
          if (text) tab.term.paste(text);
        } else {
          sendData(tab, seq());
        }
        tab.term.focus();
      });
      if (label === 'Ctrl') b.setAttribute('aria-pressed', 'false');
      tab.keybar.append(b);
    }
  }

  function buildBanner(tab) {
    tab.bannerText = mk('span', 'term-banner-text');
    tab.bannerActions = mk('span', 'term-banner-actions');
    tab.banner.append(tab.bannerText, tab.bannerActions);
  }

  function bannerButton(label, primary, fn) {
    const b = mk('button', primary ? 'primary' : '', label);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }

  function updateBanner(tab) {
    const gone = tab.status === 'exited' || tab.status === 'ended';
    const down = tab.status === 'disconnected';
    tab.banner.hidden = !(gone || down);
    if (!gone && !down) return;
    if (down) {
      tab.bannerText.textContent = 'Connection lost. Reconnecting automatically.';
      tab.bannerActions.replaceChildren(bannerButton('Reconnect now', true, () => reconnectNow(tab)));
      return;
    }
    tab.bannerText.textContent = tab.status === 'ended'
      ? 'This session is gone from the server.'
      : (tab.exitCode === null ? 'Session closed.' : 'Process exited with code ' + tab.exitCode + '.');
    tab.bannerActions.replaceChildren(
      bannerButton('Restart (Enter)', true, () => restart(tab)),
      bannerButton('Close tab', false, () => closeTab(tab.sid)));
  }

  function updateJump(tab) {
    const b = tab.term.buffer.active;
    tab.jump.hidden = b.viewportY >= b.baseY;
  }

  function makeTab(sid, label, cwd) {
    const pane = mk('div', 'term-pane');
    pane.dataset.active = 'false';
    if (sid) pane.id = 'pane-' + sid;
    const screen = mk('div', 'term-screen');
    const banner = mk('div', 'term-banner');
    banner.hidden = true;
    banner.setAttribute('role', 'status');
    const jump = mk('button', 'term-jump', 'Jump to latest');
    jump.type = 'button';
    jump.hidden = true;
    const keybar = mk('div', 'keybar');
    keybar.setAttribute('aria-label', 'Terminal keys');
    pane.append(screen, keybar);
    host.appendChild(pane);
    const term = new Terminal({
      scrollback: 10000,
      cursorBlink: true,
      allowProposedApi: true,
      convertEol: false,
      macOptionIsMeta: true,
      minimumContrastRatio: 4.5,
      fontFamily: 'ui-monospace, Menlo, Consolas, "Liberation Mono", monospace',
      fontSize: fontSize,
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(screen);
    screen.append(banner, jump);
    const tab = {
      sid, label, cwd: cwd || null, pane, screen, term, fit, banner, jump, keybar,
      ws: null, status: 'connecting', exitCode: null,
      attempts: 0, everOpened: false, retryTimer: null, closed: false,
      unread: false, title: '', quietUntil: 0, armed: false, armTimer: null, ctrl: false,
    };
    tab.search = createSearch(term, screen);
    buildBanner(tab);
    buildKeybar(tab);
    installLinks(term, { onPath: (p) => onOpenPath(p) });
    term.onData((data) => sendData(tab, data));
    term.onTitleChange((t) => { tab.title = String(t || '').slice(0, 120); if (active === tab.sid) updateTitle(); });
    term.onBell(() => { if (!isSeen(tab) && !tab.unread) { tab.unread = true; renderTabs(); } });
    term.onScroll(() => updateJump(tab));
    if (term.onWriteParsed) {
      let queued = false;
      term.onWriteParsed(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; updateJump(tab); });
      });
    }
    jump.addEventListener('click', () => { term.scrollToBottom(); term.focus(); });
    pane.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('button, input')) return;
      if (!term.hasSelection()) term.focus();
    });
    pane.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      wheelAcc += e.deltaY;
      if (Math.abs(wheelAcc) < 40) return;
      adjustFont(wheelAcc < 0 ? 1 : -1);
      wheelAcc = 0;
    }, { passive: false });
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      if ((tab.status === 'exited' || tab.status === 'ended') && e.key === 'Enter') {
        e.preventDefault();
        restart(tab);
        return false;
      }
      const mod = e.ctrlKey || e.metaKey;
      const wantsCopy = mod && !e.altKey && e.key.toLowerCase() === 'c' && (e.shiftKey || term.hasSelection());
      if (wantsCopy && term.hasSelection()) {
        copyText(term.getSelection());
        term.clearSelection();
        flashNote('Copied');
        return false;
      }
      if (wantsCopy && e.shiftKey) return false;
      return true;
    });
    return tab;
  }

  function sendResize(tab) {
    if (tab.ws && tab.ws.readyState === 1) {
      tab.ws.send(JSON.stringify({ type: 'resize', cols: tab.term.cols, rows: tab.term.rows }));
    }
  }

  function fitTab(tab) {
    try {
      tab.fit.fit();
      const rows = tab.screen.querySelector('.xterm-rows');
      const cs = getComputedStyle(tab.screen);
      const room = tab.screen.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      if (rows && room > 0 && rows.offsetHeight > room && tab.term.rows > 1) tab.term.resize(tab.term.cols, tab.term.rows - 1);
    } catch {}
    sendResize(tab);
  }

  function finish(tab, status, line) {
    tab.status = status;
    tab.term.writeln('');
    tab.term.writeln(line);
    updateBanner(tab);
    renderTabs();
  }

  function control(tab, text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (!msg || msg.type !== 'exit') return;
    tab.exitCode = Number.isFinite(msg.code) ? msg.code : null;
    finish(tab, 'exited', tab.exitCode === null ? '[session closed]' : '[process exited with code ' + tab.exitCode + ']');
    if (!isSeen(tab) && !tab.unread) { tab.unread = true; renderTabs(); }
    announce(tab.label + ' ' + statusText(tab));
  }

  function connect(tab) {
    if (tab.closed) return;
    const ws = new WebSocket(B.terminalSocketUrl(tab.sid));
    ws.binaryType = 'arraybuffer';
    tab.ws = ws;
    tab.status = 'connecting';
    ws.onopen = () => {
      if (tab.ws !== ws) return;
      if (tab.everOpened) tab.term.reset();
      tab.everOpened = true;
      tab.attempts = 0;
      tab.status = 'live';
      tab.quietUntil = Date.now() + QUIET_AFTER_OPEN_MS;
      fitTab(tab);
      updateBanner(tab);
      renderTabs();
    };
    ws.onmessage = (ev) => {
      if (tab.ws !== ws) return;
      if (typeof ev.data === 'string') { control(tab, ev.data); return; }
      tab.term.write(new Uint8Array(ev.data));
      if (!tab.unread && !isSeen(tab) && Date.now() > tab.quietUntil) {
        tab.unread = true;
        renderTabs();
      }
    };
    ws.onclose = (ev) => {
      if (tab.ws !== ws) return;
      tab.ws = null;
      if (tab.closed || tab.status === 'exited' || tab.status === 'ended') return;
      if (ev.code === 4404) {
        finish(tab, 'ended', '[session ended]');
        return;
      }
      tab.status = 'disconnected';
      tab.term.writeln('');
      tab.term.writeln('[disconnected, reconnecting]');
      updateBanner(tab);
      renderTabs();
      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** tab.attempts);
      tab.attempts += 1;
      tab.retryTimer = setTimeout(() => { tab.retryTimer = null; connect(tab); }, delay);
    };
  }

  function reconnectNow(tab) {
    if (tab.closed || tab.status !== 'disconnected') return;
    clearTimeout(tab.retryTimer);
    tab.retryTimer = null;
    tab.attempts = 0;
    connect(tab);
    renderTabs();
  }

  function show(id) {
    active = id !== 'files' && tabs.has(id) ? id : 'files';
    filesRoot.dataset.active = String(active === 'files');
    host.dataset.active = String(active !== 'files');
    for (const tab of tabs.values()) tab.pane.dataset.active = String(tab.sid === active);
    const tab = tabs.get(active);
    if (tab) tab.unread = false;
    renderTabs();
    if (tab) {
      fitTab(tab);
      updateJump(tab);
      tab.term.focus();
    }
    return active;
  }

  function attach(sid, info) {
    const tab = makeTab(sid, names[sid] || nextLabel(), info && info.cwd);
    names[sid] = tab.label;
    tabs.set(sid, tab);
    order.push(sid);
    connect(tab);
  }

  async function newTerminal({ focus = true, cwd, at, label } = {}) {
    if (!enabled || busy) return null;
    busy = true;
    const tab = makeTab(null, label || nextLabel(), cwd);
    try {
      fitTab(tab);
      const session = await B.createTerminal(base, { cols: tab.term.cols, rows: tab.term.rows, cwd });
      tab.sid = session.sid;
      tab.cwd = session.cwd || cwd || null;
      tab.pane.id = 'pane-' + session.sid;
      names[session.sid] = tab.label;
      tabs.set(session.sid, tab);
      if (Number.isInteger(at) && at >= 0 && at <= order.length) order.splice(at, 0, session.sid);
      else order.push(session.sid);
      note = '';
      persist();
      connect(tab);
      if (focus) onSelect(session.sid);
      else renderTabs();
      return session.sid;
    } catch (e) {
      tab.term.dispose();
      tab.pane.remove();
      notify({ message: 'Could not create a terminal: ' + e.message, kind: 'error' });
      renderTabs();
      return null;
    } finally {
      busy = false;
    }
  }

  async function restart(tab) {
    if (tab.closed || !tab.sid) return;
    const at = order.indexOf(tab.sid);
    const old = tab.sid;
    const sid = await newTerminal({ focus: active === old, cwd: tab.cwd || undefined, label: tab.label, at: at < 0 ? undefined : at + 1 });
    if (sid) await closeTab(old, { quiet: true });
  }

  function requestClose(sid) {
    const tab = tabs.get(sid);
    if (!tab) return;
    if (tab.status === 'exited' || tab.status === 'ended' || tab.armed) { closeTab(sid); return; }
    tab.armed = true;
    clearTimeout(tab.armTimer);
    tab.armTimer = setTimeout(() => { tab.armed = false; renderTabs(); }, ARM_MS);
    announce('close ' + tab.label + '? activate close again to confirm');
    renderTabs();
  }

  async function closeTab(sid, { quiet = false } = {}) {
    const tab = tabs.get(sid);
    if (!tab) return;
    const index = order.indexOf(sid);
    tab.closed = true;
    clearTimeout(tab.retryTimer);
    clearTimeout(tab.armTimer);
    const ws = tab.ws;
    tab.ws = null;
    if (ws) { try { ws.close(1000, 'closed'); } catch {} }
    tabs.delete(sid);
    order = order.filter((s) => s !== sid);
    tab.term.dispose();
    tab.pane.remove();
    persist();
    const wasActive = active === sid;
    if (wasActive) onSelect(order[index] || order[index - 1] || 'files');
    else renderTabs();
    try {
      await B.closeTerminal(base, sid);
    } catch {
      if (!quiet) notify({ message: 'The server did not confirm that the terminal closed.', kind: 'warn' });
    }
  }

  function rename(id, name) {
    const tab = tabs.get(id);
    if (!tab) return;
    tab.label = name.slice(0, 40);
    names[id] = tab.label;
    persist();
    renderTabs();
    announce('renamed to ' + tab.label);
  }

  function reorder(ids) {
    const same = ids.length === order.length && ids.every((id) => order.includes(id));
    if (!same) return;
    order = ids.slice();
    persist();
    renderTabs();
  }

  function adjustFont(delta) {
    setFontSize(delta === 0 ? FONT_DEFAULT : fontSize + delta);
  }

  function setFontSize(n) {
    const next = clampFont(n);
    if (next === fontSize) { flashNote('Font ' + fontSize + 'px'); return; }
    fontSize = next;
    writeJson(PREFS_KEY, { fontSize });
    for (const tab of tabs.values()) tab.term.options.fontSize = fontSize;
    const tab = tabs.get(active);
    if (tab) fitTab(tab);
    flashNote('Font ' + fontSize + 'px');
  }

  function openSearch() {
    const tab = tabs.get(active);
    if (tab) tab.search.open();
  }

  function cycle(delta) {
    const ids = ['files', ...order.filter((s) => tabs.has(s))];
    const i = ids.indexOf(active);
    onSelect(ids[(i + delta + ids.length) % ids.length]);
  }

  function nth(n) {
    const ids = order.filter((s) => tabs.has(s));
    if (ids[n - 1]) onSelect(ids[n - 1]);
  }

  async function doRestore() {
    const sessions = await B.listTerminals(base);
    const live = new Map(sessions.filter((s) => !s.exited).map((s) => [s.sid, s]));
    const keep = readStore().filter((sid) => live.has(sid));
    for (const sid of keep) attach(sid, live.get(sid));
    persist();
    renderTabs();
    if (!order.length) await newTerminal({ focus: false });
  }

  function restore() {
    if (!enabled) return Promise.resolve();
    if (!restoring) restoring = doRestore().catch(() => { restoring = null; });
    return restoring;
  }

  function setAvailability(on, text) {
    enabled = !!on;
    note = text || '';
    renderTabs();
    if (enabled) restore();
  }

  function applyTheme() {
    const theme = terminalTheme();
    for (const tab of tabs.values()) tab.term.options.theme = theme;
    renderTabs();
  }

  onThemeChange(applyTheme);

  const resizeObserver = new ResizeObserver(() => {
    const tab = tabs.get(active);
    if (tab) fitTab(tab);
  });
  resizeObserver.observe(host);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const tab = tabs.get(active);
    if (tab) { tab.unread = false; fitTab(tab); }
    for (const t of tabs.values()) reconnectNow(t);
    renderTabs();
  });
  window.addEventListener('online', () => { for (const t of tabs.values()) reconnectNow(t); });

  return {
    show,
    has: (id) => tabs.has(id),
    labelOf: (id) => (tabs.get(id) ? tabs.get(id).label : 'files'),
    active: () => active,
    list: () => order.filter((s) => tabs.has(s)).map((s) => ({ id: s, label: tabs.get(s).label, status: statusText(tabs.get(s)) })),
    isEnabled: () => enabled,
    restore,
    setAvailability,
    newTerminal,
    closeActive: () => { if (tabs.has(active)) requestClose(active); },
    cycle,
    nth,
    openSearch,
    adjustFont,
    renameActive: () => { if (tabs.has(active)) bar.startRename(active); },
    restartActive: () => { const t = tabs.get(active); if (t) restart(t); },
    clearActive: () => { const t = tabs.get(active); if (t) { t.term.clear(); t.term.focus(); } },
    refreshTabs: renderTabs,
  };
}
