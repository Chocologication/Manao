export const ELEMENT_SELECTION_MESSAGE_TYPE = 'manao:element-selection';
export const ELEMENT_PICKER_CONTROL_TYPE = 'manao:element-picker';
export const ELEMENT_SELECTION_MESSAGE_VERSION = 1;
export const MAX_ELEMENT_SELECTION_MESSAGE_BYTES = 8 * 1024;
const ELEMENT_SELECTION_MESSAGE_KEYS = ['pathname', 'selector', 'sessionId', 'tag', 'text', 'type', 'version'];

export type PreviewElementSelection = {
  type: typeof ELEMENT_SELECTION_MESSAGE_TYPE;
  version: typeof ELEMENT_SELECTION_MESSAGE_VERSION;
  sessionId: string;
  tag: string;
  selector: string;
  pathname: string;
  text: string;
};

export type PreviewElementContext = PreviewElementSelection & {
  projectId: string;
  runId: string;
  endpointOrigin: string;
};

const CSS_SIMPLE_PART = String.raw`[A-Za-z][A-Za-z0-9-]{0,63}(?:#[A-Za-z_][A-Za-z0-9_-]{0,63})?(?:\.[A-Za-z_][A-Za-z0-9_-]{0,63}){0,4}(?::nth-of-type\([1-9][0-9]{0,3}\))?`;
const SIMPLE_SELECTOR = new RegExp('^' + CSS_SIMPLE_PART + '(?: *> *' + CSS_SIMPLE_PART + '){0,7}$');
const SAFE_PATHNAME = /^\/(?:[A-Za-z0-9._~!$&'()*+,;=:@/-]|%[A-Fa-f0-9]{2})*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function payloadFits(value: unknown): boolean {
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === 'string' &&
      new TextEncoder().encode(serialized).byteLength <= MAX_ELEMENT_SELECTION_MESSAGE_BYTES;
  } catch {
    return false;
  }
}

/** Parse only the bounded, display-safe payload emitted by the preview bridge. */
export function parsePreviewElementSelection(value: unknown): PreviewElementSelection | null {
  if (!isRecord(value) || Object.keys(value).length !== ELEMENT_SELECTION_MESSAGE_KEYS.length ||
    !ELEMENT_SELECTION_MESSAGE_KEYS.every(key => Object.hasOwn(value, key))) return null;
  if (value.type !== ELEMENT_SELECTION_MESSAGE_TYPE || value.version !== ELEMENT_SELECTION_MESSAGE_VERSION) return null;
  if (typeof value.sessionId !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(value.sessionId)) return null;
  if (typeof value.tag !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value.tag)) return null;
  if (typeof value.selector !== 'string' || value.selector.length > 512 || !SIMPLE_SELECTOR.test(value.selector)) return null;
  const lastSegment = value.selector.split('>').at(-1)?.trim();
  if (lastSegment?.match(/^[a-z][a-z0-9-]*/i)?.[0] !== value.tag) return null;
  if (typeof value.pathname !== 'string' || value.pathname.length > 256 ||
    value.pathname.includes('//') || !SAFE_PATHNAME.test(value.pathname)) return null;
  if (typeof value.text !== 'string' || value.text.length > 280 ||
    Array.from(value.text).some(character => {
      const code = character.codePointAt(0)!;
      return code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f) || code === 0x7f;
    })) return null;

  if (!payloadFits(value)) return null;
  return {
    type: ELEMENT_SELECTION_MESSAGE_TYPE,
    version: ELEMENT_SELECTION_MESSAGE_VERSION,
    sessionId: value.sessionId,
    tag: value.tag,
    selector: value.selector,
    pathname: value.pathname,
    text: value.text.trim().replace(/\s+/g, ' '),
  };
}

/** Enforce the browser's WindowProxy identity and exact origin before parsing data. */
export function parseTrustedPreviewMessage(
  event: Pick<MessageEvent<unknown>, 'source' | 'origin' | 'data'>,
  expectedWindow: Window,
  expectedOrigin: string,
  expectedSessionId: string,
): PreviewElementSelection | null {
  if (event.source !== expectedWindow || event.origin !== expectedOrigin) return null;
  const selection = parsePreviewElementSelection(event.data);
  return selection?.sessionId === expectedSessionId ? selection : null;
}

export function validatePreviewEndpoint(
  endpointUrl: string | null,
  trustedPreviewOrigin: string | null,
  appOrigin: string,
): { ok: true; url: URL; origin: string } | { ok: false; reason: string } {
  if (!endpointUrl) return { ok: false, reason: '当前运行没有可用的 Web 访问地址。' };
  if (!trustedPreviewOrigin) {
    return { ok: false, reason: '未确认项目预览来源，暂时无法选取元素。' };
  }

  let endpoint: URL;
  let trustedOrigin: URL;
  let application: URL;
  try {
    endpoint = new URL(endpointUrl);
    trustedOrigin = new URL(trustedPreviewOrigin);
    application = new URL(appOrigin);
  } catch {
    return { ok: false, reason: '预览地址配置无效，已阻止嵌入。' };
  }

  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    return { ok: false, reason: '预览地址协议或凭据不安全，已阻止嵌入。' };
  }
  if (trustedOrigin.origin !== trustedPreviewOrigin || endpoint.origin !== trustedOrigin.origin) {
    return { ok: false, reason: '预览地址与当前项目的服务地址不匹配。' };
  }
  if (endpoint.hostname === application.hostname) {
    return { ok: false, reason: '预览地址与工作台共用主机，无法安全启用脚本隔离。' };
  }
  if (application.protocol === 'https:' && endpoint.protocol === 'http:') {
    return { ok: false, reason: 'HTTPS 工作台需要 HTTPS 预览地址。' };
  }

  return { ok: true, url: endpoint, origin: endpoint.origin };
}
