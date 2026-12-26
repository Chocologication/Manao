import DOMPurify from 'dompurify';
import { createUuid } from '@/lib/uuid';

// The iframe receives sanitized markup and one nonce-bound picker, never project JS.
const picker = String.raw`
(() => {
  let session = null;
  let targetOrigin = null;
  let previous = null;
  const clear = () => {
    previous?.removeAttribute('data-manao-hover');
    previous = null;
  };
  addEventListener('message', event => {
    const msg = event.data;
    if (event.source !== parent || !/^https?:\/\//.test(event.origin)
      || msg?.type !== 'manao:element-picker' || msg.version !== 1
      || !/^[a-zA-Z0-9_-]{16,80}$/.test(msg.sessionId) || typeof msg.active !== 'boolean') return;
    if (!msg.active && msg.sessionId !== session) return;
    clear();
    session = msg.active ? msg.sessionId : null;
    targetOrigin = event.origin;
    document.body.toggleAttribute('data-manao-select', !!session);
  });
  const safe = value => /^[A-Za-z_][\w-]{0,63}$/.test(value);
  function selector(node) {
    const parts = [];
    while (node && node !== document.body && parts.length < 8) {
      const tag = node.localName;
      if (safe(node.id) && document.querySelectorAll('#' + node.id).length === 1) {
        parts.unshift(tag + '#' + node.id);
        break;
      }
      let position = 1;
      for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) {
        if (prev.localName === tag) position++;
      }
      parts.unshift(tag + ':nth-of-type(' + position + ')');
      node = node.parentElement;
    }
    return parts.join(' > ');
  }
  document.addEventListener('mouseover', event => {
    if (!session) return;
    clear();
    previous = event.target;
    previous.setAttribute('data-manao-hover', '');
  }, true);
  document.addEventListener('click', event => {
    event.preventDefault();
    const el = event.target;
    if (!event.isTrusted || !session || !(el instanceof HTMLElement) || !document.body.contains(el) || el === document.body) return;
    clear();
    el.setAttribute('data-manao-hover', '');
    parent.postMessage({
      type: 'manao:element-selection', version: 1, sessionId: session, pathname: '/',
      tag: el.localName, selector: selector(el), text: el.innerText.trim().replace(/\s+/g, ' ').slice(0, 140)
    }, targetOrigin);
    session = null;
    document.body.removeAttribute('data-manao-select');
  }, true);
})();
`;

export const MAX_PREVIEW_BYTES = 256 * 1024;

export function staticPreview(html: string, enablePicker = false): string {
  if (html.length > MAX_PREVIEW_BYTES || new TextEncoder().encode(html).byteLength > MAX_PREVIEW_BYTES) {
    throw new Error('页面超过 256 KiB，请选择较小的 HTML 文件。');
  }
  const nonce = createUuid().replaceAll('-', '');
  const clean = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true, RETURN_DOM: true,
    ALLOWED_TAGS: ['html','head','body','style','main','header','footer','nav','article','section','aside',
      'div','p','h1','h2','h3','h4','h5','h6','span','button','label','a','ul','ol','li','b','i','em',
      'strong','small','time','br','hr','table','thead','tbody','tr','td','th','pre','code','blockquote','figure','figcaption'],
    ALLOWED_ATTR: ['id','class','style','lang','title','role','dir'], ALLOW_DATA_ATTR: false,
    FORBID_CONTENTS: ['title','script','iframe','object','embed','template','svg','math','noscript'],
  });
  const policy = "default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; script-src " +
    (enablePicker ? "'nonce-" + nonce + "'" : "'none'");
  const style = 'body[data-manao-select] *{cursor:crosshair!important}[data-manao-hover]{outline:3px solid #0f9f81!important;outline-offset:3px!important}';
  if (!(clean instanceof Element) || clean.localName !== 'html') throw new Error('无法生成受限预览。');
  const headMarkup = clean.querySelector('head')?.innerHTML ?? '';
  const bodyMarkup = clean.querySelector('body')?.outerHTML ?? '<body></body>';
  const bridge = enablePicker ? '<style>' + style + '</style><script nonce="' + nonce + '">' + picker + '</script>' : '';
  return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
    headMarkup + bridge + '</head>' + bodyMarkup + '</html>';
}
