import test from 'node:test';
import assert from 'node:assert/strict';
import { installManaoElementPicker } from './element-picker.js';

class ElementStub {
  constructor(localName, values = {}) {
    this.localName = localName;
    this.id = values.id ?? '';
    this.className = values.className ?? '';
    this.innerText = values.innerText ?? '';
    this.parentElement = null;
    this.children = [];
    this.style = { cursor: '' };
  }
  append(child) { child.parentElement = this; this.children.push(child); }
  closest() { return null; }
  matches(selector) { return selector.startsWith(this.localName + ',') || selector.startsWith(this.localName + ' ') || this.localName === 'input'; }
  getAttribute() { return null; }
}

function createHarness({ standalone = false } = {}) {
  const windowListeners = new Map();
  const documentListeners = new Map();
  const sent = [];
  const parent = { postMessage: (data, targetOrigin) => sent.push({ data, targetOrigin }) };
  const windowRef = {
    parent,
    Element: ElementStub,
    location: { pathname: '/lab/topic' },
    CSS: { escape: value => value },
    addEventListener: (type, listener) => windowListeners.set(type, listener),
    removeEventListener: type => windowListeners.delete(type),
  };
  if (standalone) windowRef.parent = windowRef;

  const html = new ElementStub('html');
  const body = new ElementStub('body');
  const main = new ElementStub('main');
  const button = new ElementStub('button', { id: 'start', innerText: '开始学习' });
  const elements = [button];
  html.append(body); body.append(main); main.append(button);
  const attributes = new Set();
  html.attributes = attributes;
  html.setAttribute = name => attributes.add(name);
  html.removeAttribute = name => attributes.delete(name);
  const styles = [];
  const documentRef = {
    body,
    documentElement: html,
    head: { append: style => styles.push(style) },
    querySelectorAll: selector => elements.filter(element =>
      selector === element.localName + (element.id ? '#' + element.id : '')),
    createElement: () => ({ dataset: {}, textContent: '', remove() { this.removed = true; } }),
    addEventListener: (type, listener) => {
      const listeners = documentListeners.get(type) ?? new Set();
      listeners.add(listener); documentListeners.set(type, listeners);
    },
    removeEventListener: (type, listener) => {
      const listeners = documentListeners.get(type);
      listeners?.delete(listener);
      if (listeners?.size === 0) documentListeners.delete(type);
    },
  };
  const dispatchMessage = (data, source = parent, origin = 'https://manao.test') => {
    windowListeners.get('message')?.({ data, source, origin });
  };
  const control = (active, sessionId = 'a'.repeat(32), parentOrigin = 'https://manao.test') => ({
    type: 'manao:element-picker', version: 1, active, sessionId, parentOrigin,
  });
  return { button, control, dispatchMessage, documentListeners, elements, html, parent, sent, styles, windowListeners, windowRef, documentRef };
}

test('requires the real parent and its exact claimed origin before enabling the picker', () => {
  const h = createHarness();
  const dispose = installManaoElementPicker(h.windowRef, h.documentRef);
  h.dispatchMessage(h.control(true), {}, 'https://manao.test');
  h.dispatchMessage(h.control(true), h.parent, 'https://attacker.test');
  h.dispatchMessage({ ...h.control(true), extra: 'ignored' });
  h.dispatchMessage(h.control(true, 'a'.repeat(32), 'https://attacker.test'));
  assert.equal(h.documentListeners.has('click'), false);
  assert.equal(h.html.attributes?.has('data-manao-picking'), false);
  dispose();
});

test('starts only after opt in, emits the bounded seven-field selection, and detaches immediately', () => {
  const h = createHarness();
  const dispose = installManaoElementPicker(h.windowRef, h.documentRef);
  h.dispatchMessage(h.control(true));
  assert.equal(h.documentListeners.has('click'), true);
  assert.equal(h.html.style.cursor, 'crosshair');
  assert.equal(h.html.attributes.has('data-manao-picking'), true);

  let defaultPrevented = false;
  let propagationStopped = false;
  const click = h.documentListeners.get('click').values().next().value;
  click({ isTrusted: false, target: h.button, preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(h.sent.length, 0);

  click({
    isTrusted: true,
    target: h.button,
    preventDefault: () => { defaultPrevented = true; },
    stopImmediatePropagation: () => { propagationStopped = true; },
  });

  assert.equal(defaultPrevented, true);
  assert.equal(propagationStopped, true);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].targetOrigin, 'https://manao.test');
  assert.deepEqual(Object.keys(h.sent[0].data).sort(), ['pathname', 'selector', 'sessionId', 'tag', 'text', 'type', 'version']);
  assert.deepEqual(h.sent[0].data, {
    type: 'manao:element-selection',
    version: 1,
    sessionId: 'a'.repeat(32),
    tag: 'button',
    selector: 'button#start',
    pathname: '/lab/topic',
    text: '开始学习',
  });
  assert.equal(h.documentListeners.has('click'), false);
  assert.equal(h.html.attributes.has('data-manao-picking'), false);
  assert.equal(h.html.style.cursor, '');
  assert.equal(h.styles[0].removed, true);
  dispose();
});

test('only the matching stop session detaches active listeners', () => {
  const h = createHarness();
  const dispose = installManaoElementPicker(h.windowRef, h.documentRef);
  h.dispatchMessage(h.control(true));
  h.dispatchMessage(h.control(false, 'b'.repeat(32)));
  assert.equal(h.documentListeners.has('click'), true);
  h.dispatchMessage(h.control(false));
  assert.equal(h.documentListeners.has('click'), false);
  dispose();
});

test('never sends values from form controls', () => {
  const h = createHarness();
  const secretInput = new ElementStub('input', { id: 'password', innerText: 'account-secret' });
  secretInput.value = 'account-secret';
  h.documentRef.body.append(secretInput);
  h.elements.push(secretInput);
  const dispose = installManaoElementPicker(h.windowRef, h.documentRef);
  h.dispatchMessage(h.control(true));
  const click = h.documentListeners.get('click').values().next().value;
  click({ isTrusted: true, target: secretInput, preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(h.sent[0].data.text, '');
  assert.equal(JSON.stringify(h.sent[0].data).includes('account-secret'), false);
  dispose();
});

test('does not emit a selection for an unbounded or malformed pathname', () => {
  const h = createHarness();
  h.windowRef.location.pathname = '/private?token=secret';
  const dispose = installManaoElementPicker(h.windowRef, h.documentRef);
  h.dispatchMessage(h.control(true));
  const click = h.documentListeners.get('click').values().next().value;
  click({ isTrusted: true, target: h.button, preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(h.sent.length, 0);
  dispose();
});

test('does not attach even the control channel when opened without a parent frame', () => {
  const h = createHarness({ standalone: true });
  const dispose = installManaoElementPicker(h.windowRef, h.documentRef);
  assert.equal(h.windowListeners.size, 0);
  assert.equal(h.documentListeners.size, 0);
  dispose();
});
