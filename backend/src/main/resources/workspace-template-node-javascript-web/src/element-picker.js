const CONTROL_TYPE = 'manao:element-picker';
const SELECTION_TYPE = 'manao:element-selection';
const VERSION = 1;
const MAX_TEXT = 280;
const MAX_PATHNAME = 256;
const SAFE_PATHNAME = /^\/(?:[A-Za-z0-9._~!$&'()*+,;=:@/-]|%[A-Fa-f0-9]{2})*$/;
const ALLOWED_TAGS = new Set(['a', 'article', 'aside', 'button', 'footer', 'form', 'h1', 'h2', 'h3', 'header', 'input', 'label', 'li', 'main', 'nav', 'p', 'section', 'select', 'span', 'textarea']);

/** Installs an opt-in bridge. A page opened outside its parent preview stays inert. */
export function installManaoElementPicker(windowRef = window, documentRef = document) {
  if (windowRef.parent === windowRef) return () => {};

  let activeSession = null;
  let activeParentOrigin = null;
  let removeSelectionListeners = null;

  const escapeCss = value => windowRef.CSS?.escape
    ? windowRef.CSS.escape(value)
    : value.replace(/[^A-Za-z0-9_-]/g, character => '\\' + character);

  const selectorFor = element => {
    const parts = [];
    let current = element;
    while (current && current !== documentRef.body && parts.length < 8) {
      if (!ALLOWED_TAGS.has(current.localName)) return null;
      let part = current.localName;
      if (current.id && /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(current.id)) {
        parts.unshift(part + '#' + escapeCss(current.id));
        break;
      }
      const className = typeof current.className === 'string'
        ? current.className.split(/\s+/).filter(name => /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(name)).slice(0, 3)
        : [];
      for (const name of className) part += '.' + escapeCss(name);
      if (current.parentElement) {
        const siblings = Array.from(current.parentElement.children).filter(node => node.localName === current.localName);
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')';
      }
      parts.unshift(part);
      current = current.parentElement;
    }
    const selector = parts.length ? parts.join(' > ') : null;
    if (!selector || selector.length > 512) return null;
    try {
      const matches = documentRef.querySelectorAll(selector);
      return matches.length === 1 && matches[0] === element ? selector : null;
    } catch {
      return null;
    }
  };

  const describeTarget = target => {
    const ElementClass = windowRef.Element;
    if (!ElementClass || !(target instanceof ElementClass) || target.closest('script, style, [data-manao-ignore]')) return null;
    let element = target;
    while (element && !ALLOWED_TAGS.has(element.localName)) element = element.parentElement;
    if (!element) return null;
    const selector = selectorFor(element);
    if (!selector) return null;
    const pathname = typeof windowRef.location?.pathname === 'string' ? windowRef.location.pathname : '';
    if (pathname.length > MAX_PATHNAME || pathname.includes('//') || !SAFE_PATHNAME.test(pathname)) return null;
    const formControl = element.matches('input, select, textarea, [contenteditable="true"]');
    return {
      type: SELECTION_TYPE,
      version: VERSION,
      sessionId: activeSession,
      tag: element.localName,
      selector,
      pathname,
      text: formControl ? '' : (element.innerText || element.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT),
    };
  };

  const stopPicker = () => {
    removeSelectionListeners?.();
    removeSelectionListeners = null;
    activeSession = null;
    activeParentOrigin = null;
    documentRef.documentElement?.removeAttribute('data-manao-picking');
  };

  const startPicker = (sessionId, parentOrigin) => {
    if (activeSession === sessionId && activeParentOrigin === parentOrigin) return;
    stopPicker();
    activeSession = sessionId;
    activeParentOrigin = parentOrigin;
    documentRef.documentElement.setAttribute('data-manao-picking', 'true');
    const style = documentRef.createElement('style');
    style.dataset.manaoIgnore = 'true';
    style.textContent = 'html[data-manao-picking="true"] *:hover{outline:2px solid #315fae!important;outline-offset:2px}';
    documentRef.head.append(style);
    const previousCursor = documentRef.documentElement.style.cursor;
    documentRef.documentElement.style.cursor = 'crosshair';

    const onClick = event => {
      if (!event.isTrusted) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const message = describeTarget(event.target);
      if (!message) return;
      windowRef.parent.postMessage(message, activeParentOrigin);
      stopPicker();
    };
    documentRef.addEventListener('click', onClick, true);
    removeSelectionListeners = () => {
      documentRef.removeEventListener('click', onClick, true);
      style.remove();
      documentRef.documentElement.style.cursor = previousCursor;
    };
  };

  const onMessage = event => {
    if (event.source !== windowRef.parent || !event.data || typeof event.data !== 'object' || Array.isArray(event.data)) return;
    if (Object.keys(event.data).sort().join('|') !== 'active|parentOrigin|sessionId|type|version') return;
    let parentOrigin;
    try { parentOrigin = new URL(event.data.parentOrigin); } catch { return; }
    if (parentOrigin.origin !== event.data.parentOrigin || event.origin !== event.data.parentOrigin ||
        !['http:', 'https:'].includes(parentOrigin.protocol)) return;
    if (event.data.type !== CONTROL_TYPE || event.data.version !== VERSION ||
        typeof event.data.sessionId !== 'string' || !/^[A-Za-z0-9_-]{32,80}$/.test(event.data.sessionId) ||
        typeof event.data.active !== 'boolean') return;
    if (event.data.active) startPicker(event.data.sessionId, parentOrigin.origin);
    else if (activeSession === event.data.sessionId) stopPicker();
  };

  windowRef.addEventListener('message', onMessage);
  return () => {
    stopPicker();
    windowRef.removeEventListener('message', onMessage);
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  installManaoElementPicker(window, document);
}
