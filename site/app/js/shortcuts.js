function handleGlobal(e, a) {
  if (a.overlayOpen()) return false;
  const alt = e.altKey && !e.ctrlKey && !e.metaKey;
  if (alt && !e.shiftKey) {
    if (e.code === 'Digit0') { a.goFiles(); return true; }
    const m = /^Digit([1-9])$/.exec(e.code);
    if (m) { a.goTerminal(Number(m[1])); return true; }
    return false;
  }
  if (alt && e.shiftKey) {
    switch (e.code) {
      case 'KeyT': a.newTerminal(); return true;
      case 'KeyW': a.closeTerminal(); return true;
      case 'KeyR': a.renameTerminal(); return true;
      case 'KeyP': a.palette(); return true;
      case 'ArrowLeft': a.cycle(-1); return true;
      case 'ArrowRight': a.cycle(1); return true;
      default: return false;
    }
  }
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
    if (e.code === 'KeyP') { a.palette(); return true; }
    if (e.code === 'KeyF' && a.terminalActive()) { a.searchTerminal(); return true; }
    return false;
  }
  if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey) {
    if (e.code === 'Equal' || e.code === 'NumpadAdd') { a.font(1); return true; }
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') { a.font(-1); return true; }
    if (e.code === 'Digit0' || e.code === 'Numpad0') { a.font(0); return true; }
  }
  return false;
}

export function installShortcuts({ state, announce, closeFileDialog, filesMarked, clearFileSelection, previewNeighbours, openPreview, actions }) {
  window.addEventListener('keydown', (e) => {
    if (handleGlobal(e, actions)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  window.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t instanceof Element && t.closest('#term-host')) return;
    const typing = t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable);
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (typing) {
      if (e.key === 'Escape') t.blur();
      return;
    }
    if (e.key === 'Escape') {
      if (state.files.dialog) {
        if (!state.files.dialog.busy) closeFileDialog();
        return;
      }
      if (state.tab === 'files' && filesMarked().size) clearFileSelection();
      return;
    }
    if (e.key === '?') {
      e.preventDefault();
      actions.help();
      return;
    }
    if (state.tab !== 'files') return;
    if (e.key === '/') {
      const el = document.querySelector('#files-root input[type="search"]') || document.querySelector('#files-root input[type="text"]');
      if (el) {
        e.preventDefault();
        el.focus();
        announce('filter focused');
      }
      return;
    }
    if (e.key === 'Backspace' && !state.files.dialog) {
      e.preventDefault();
      actions.filesUp();
      return;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && state.files.preview) {
      const { prev, next } = previewNeighbours();
      const target = e.key === 'ArrowLeft' ? prev : next;
      if (target) {
        e.preventDefault();
        openPreview(target);
      }
    }
  });

  window.addEventListener('dragover', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('.ds-dropzone, .tab-group')) e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('.ds-dropzone, .tab-group')) e.preventDefault();
  });
}
