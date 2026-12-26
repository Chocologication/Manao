import type { ApiErrorBody, ApiErrorCode } from '../contracts/api';
import { ApiRequestError } from './ApiRequestError';

const API_PREFIX = '/api/v1/';
const API_ERROR_CODES: ReadonlySet<string> = new Set([
  'RUN_SHARE_NOT_TERMINAL', 'RUN_SHARE_PREVIEW_CHANGED', 'RUN_SHARE_ALREADY_ACTIVE',
  'RUN_SHARE_REQUEST_MISMATCH', 'RUN_SHARE_EXPIRED', 'RUN_SHARE_REVOKED', 'RUN_SHARE_NOT_FOUND',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'PROJECT_LIMIT_REACHED',
  'VALIDATION_ERROR',
  'INTERNAL_ERROR',
  'INVALID_PATH',
  'FILE_TOO_LARGE',
  'BINARY_FILE',
  'PROJECT_LOCKED',
  'WORKSPACE_RECONCILIATION_REQUIRED',
  'WORKSPACE_REVISION_CONFLICT',
  'ENTRY_ALREADY_EXISTS',
  'ENTRY_NOT_FOUND',
  'DIRECTORY_NOT_EMPTY',
  'RUN_ALREADY_ACTIVE',
  'RUN_STATE_CONFLICT',
  'RUN_NOT_FOUND',
  'LOG_TICKET_NOT_AVAILABLE',
  'TERMINAL_NOT_AVAILABLE',
  'TERMINAL_SESSION_ALREADY_ACTIVE',
  'TERMINAL_TICKET_NOT_AVAILABLE',
  'PROJECT_CREATING',
  'PROJECT_BUSY',
  'PROJECT_CLEANUP_INCOMPLETE',
  'PUBLIC_PORT_RESERVED',
  'PUBLIC_PORT_IN_USE',
  'PUBLIC_PORT_PREFLIGHT_UNAVAILABLE',
  'CREATE_REQUEST_MISMATCH',
  'DEPENDENCY_NOT_READY',
  'NODE_RUNTIME_NOT_CONFIGURED',
  'DEPENDENCY_RECOVERY_REQUIRED',
  'PUBLIC_ENDPOINT_UNCONFIRMED',
  'DEPENDENCY_REQUEST_MISMATCH',
  'PYTHON_DEPENDENCY_UNSUPPORTED',
  'PYTHON_DEPENDENCY_NO_WHEEL',
  'PYTHON_DEPENDENCY_RESOLUTION_FAILED',
  'PYTHON_DEPENDENCY_TIMEOUT',
  'AI_PROJECT_NOT_ENABLED',
  'AI_TASK_ACTIVE',
  'AI_TASK_MISMATCH',
  'AI_TASK_NOT_FOUND',
  'AI_CREDENTIALS_UNAVAILABLE', 'AI_VISION_UNSUPPORTED', 'AI_APPLY_MISMATCH', 'AI_APPLY_INTERRUPTED', 'AI_APPLY_CONFLICT',
  'AI_BUSY', 'AI_MODEL_REJECTED', 'AI_MODEL_DISCONNECTED', 'AI_MODEL_INCOMPLETE', 'AI_MODEL_UNAVAILABLE', 'AI_MODEL_PROTOCOL', 'AI_WORKER_NOT_CONFIGURED', 'PATH_FORBIDDEN',
  'AI_READ_ONLY', 'AI_STOPPED', 'AI_TOOL_BUDGET', 'AI_REVIEW_ISOLATED', 'WORKSPACE_CONFLICT',
  'AI_ATTACHMENT_TOO_LARGE','AI_ATTACHMENT_EXPIRED','AI_ATTACHMENT_UNAVAILABLE','AI_ATTACHMENT_NOT_FOUND','AI_ATTACHMENT_CONFLICT','AI_IMAGE_INPUT_DISABLED',
  // Account lifecycle fixed error codes (design section 9).
  'CAPTCHA_INVALID',
  'EMAIL_CODE_INVALID',
  'AUTH_RATE_LIMITED',
  'USERNAME_TAKEN',
  'EMAIL_TAKEN',
  'REGISTRATION_CLOSED',
  'MAIL_NOT_CONFIGURED',
  'MAIL_SEND_FAILED',
  'CURRENT_PASSWORD_INVALID',
  'TEAM_NOT_FOUND',
  'TEAM_DISBANDING',
  'TEAM_LIMIT_REACHED',
  'TEAM_MEMBER_LIMIT_REACHED',
  'TEAM_INVITEE_NOT_FOUND',
  'TEAM_ALREADY_MEMBER',
  'TEAM_MEMBER_REMOVING',
  'TEAM_INVITATION_ALREADY_PENDING',
  'TEAM_INVITATION_NOT_FOUND',
  'TEAM_INVITATION_NOT_PENDING',
  'TEAM_CAPTAIN_CANNOT_LEAVE',
  'TEAM_TASK_NOT_FOUND',
  'TEAM_TEMPLATE_LOCKED',
  'TEAM_TASK_PROJECT_ALREADY_EXISTS',
  'TEAM_PROJECT_LIMIT_REACHED',
  'PROJECT_NAME_TAKEN',
  'TEAM_MATERIAL_NOT_FOUND',
  'TEAM_MATERIAL_UNSUPPORTED',
  'TEAM_MATERIAL_TOO_LARGE',
  'TEAM_MATERIAL_QUOTA_EXCEEDED',
  'TEAM_MATERIAL_PARSE_FAILED',
  'TEAM_MATERIAL_PARSER_BUSY',
  'TEAM_MATERIAL_PREVIEW_UNSUPPORTED',
]);

export type HttpClientOptions = {
  getAccessToken(): string | null;
  onUnauthorized(): void;
  fetchImpl?: typeof fetch;
};

export type HttpRequestOptions = {
  onResponse?: (response:Response)=>void;
  method?: string;
  body?: unknown;
  auth?: boolean;
  signal?: AbortSignal;
  /**
   * The caller owns the 401 decision (e.g. a snapshot-guarded session check):
   * do not run the global current-token unauthorized cleanup for this request.
   */
  suppressUnauthorized?: boolean;
};

export type BlobRequestOptions = {
  method?: string;
  auth?: boolean;
  accept?: string;
  fallbackName?: string;
  signal?: AbortSignal;
  requireCurrentSession?: boolean;
  rejectEmpty?: boolean;
};

export type BinaryRequestOptions = {
  method?: string;
  auth?: boolean;
  accept?: string;
  signal?: AbortSignal;
  requireCurrentSession?: boolean;
};

export type BlobResponse = {
  blob: Blob;
  filename: string;
};

let configuredClient: HttpClient | null = null;

export function setHttpClient(client: HttpClient | null): void {
  configuredClient = client;
}

export function getHttpClient(): HttpClient {
  if (configuredClient === null) {
    throw new Error('HttpClient is not configured');
  }
  return configuredClient;
}

export class HttpClient {
  private readonly getAccessToken: () => string | null;
  private readonly onUnauthorized: () => void;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpClientOptions) {
    this.getAccessToken = options.getAccessToken;
    this.onUnauthorized = options.onUnauthorized;
    // Look up fetch per request so MSW can patch globalThis.fetch after module init.
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async request<T = unknown>(url: string, options: HttpRequestOptions = {}): Promise<T> {
    const headers = new Headers();
    headers.set('Accept', 'application/json');
    const form = options.body instanceof FormData;
    if (options.body !== undefined && !form) {
      headers.set('Content-Type', 'application/json');
    }
    const response = await this.send(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : form ? options.body as FormData : JSON.stringify(options.body),
      auth: options.auth,
      signal: options.signal,
      suppressUnauthorized: options.suppressUnauthorized,
    });
    options.onResponse?.(response);
    return readSuccessBody<T>(response);
  }

  async requestStream(
    url: string,
    options: { signal?: AbortSignal; suppressUnauthorized?: boolean } = {},
  ): Promise<Response> {
    return this.send(url, {
      method: 'GET',
      headers: new Headers({ Accept: 'text/event-stream' }),
      signal: options.signal,
      suppressUnauthorized: options.suppressUnauthorized,
    });
  }

  async requestBlob(url: string, options: BlobRequestOptions = {}): Promise<BlobResponse> {
    const sessionToken = options.requireCurrentSession ? this.getAccessToken() : null;
    if (options.requireCurrentSession && (sessionToken === null || options.auth === false)) {
      throw new DOMException('Session ended', 'AbortError');
    }
    const headers = new Headers();
    headers.set('Accept', options.accept ?? 'application/octet-stream');
    const response = await this.send(url, {
      method: options.method ?? 'GET',
      headers,
      auth: options.auth,
      signal: options.signal,
    });
    if (response.status === 204) {
      throw new Error('Unexpected empty binary response');
    }
    const blob = await response.blob();
    options.signal?.throwIfAborted();
    if (options.requireCurrentSession && this.getAccessToken() !== sessionToken) {
      throw new DOMException('Session ended', 'AbortError');
    }
    if (options.rejectEmpty && blob.size === 0) {
      throw new Error('Unexpected empty binary response');
    }
    return {
      blob,
      filename: resolveDownloadFilename(
        response.headers.get('Content-Disposition'),
        options.fallbackName,
      ),
    };
  }

  async requestBinary(url: string, options: BinaryRequestOptions = {}): Promise<Uint8Array> {
    const sessionToken = options.requireCurrentSession ? this.getAccessToken() : null;
    if (options.requireCurrentSession && (sessionToken === null || options.auth === false)) {
      throw new DOMException('Session ended', 'AbortError');
    }
    const headers = new Headers();
    headers.set('Accept', options.accept ?? 'application/octet-stream');
    const response = await this.send(url, {
      method: options.method ?? 'GET',
      headers,
      auth: options.auth,
      signal: options.signal,
    });
    if (response.status === 204) {
      throw new Error('Unexpected empty binary response');
    }
    const buffer = await response.arrayBuffer();
    options.signal?.throwIfAborted();
    if (options.requireCurrentSession && this.getAccessToken() !== sessionToken) {
      throw new DOMException('Session ended', 'AbortError');
    }
    if (buffer.byteLength === 0) {
      throw new Error('Unexpected empty binary response');
    }
    return new Uint8Array(buffer);
  }

  private async send(
    url: string,
    options: {
      method: string;
      headers: Headers;
      body?: BodyInit;
      auth?: boolean;
      signal?: AbortSignal;
      suppressUnauthorized?: boolean;
    },
  ): Promise<Response> {
    assertRelativeApiV1Url(url);

    const sentToken = options.auth === false ? null : this.getAccessToken();
    if (sentToken) {
      options.headers.set('Authorization', `Bearer ${sentToken}`);
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: options.method,
        headers: options.headers,
        body: options.body,
        signal: options.signal,
      });
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      throw new Error('Network request failed');
    }

    if (!response.ok) {
      const body = await readApiErrorBody(response);
      // Login 401 is invalid credentials. Session cleanup only runs when the
      // rejected Bearer token is still the current session credential.
      if (
        response.status === 401 &&
        options.suppressUnauthorized !== true &&
        sentToken !== null &&
        sentToken === this.getAccessToken()
      ) {
        this.onUnauthorized();
      }
      throw new ApiRequestError(response.status, body);
    }

    return response;
  }
}

function isAbortError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  if ('name' in error && error.name === 'AbortError') {
    return true;
  }
  return typeof DOMException !== 'undefined' && error instanceof DOMException && error.code === DOMException.ABORT_ERR;
}

function assertRelativeApiV1Url(url: string): void {
  if (!url.startsWith(API_PREFIX) || url.includes('://')) {
    throw new Error('Relative /api/v1/ URL required');
  }
}

async function readApiErrorBody(response: Response): Promise<ApiErrorBody | null> {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    return parseApiErrorBody(JSON.parse(text));
  } catch {
    return null;
  }
}

function parseApiErrorBody(value: unknown): ApiErrorBody | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.code !== 'string' ||
    !API_ERROR_CODES.has(record.code) ||
    typeof record.message !== 'string' ||
    typeof record.traceId !== 'string'
  ) {
    return null;
  }
  return {
    code: record.code as ApiErrorCode,
    message: record.message,
    traceId: record.traceId,
  };
}

async function readSuccessBody<T>(response: Response): Promise<T> {
  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) {
    return null;
  }
  const extended = /filename\*\s*=\s*(?:UTF-8)''([^;]+)/i.exec(header);
  if (extended?.[1]) {
    try {
      return decodeURIComponent(extended[1].trim());
    } catch {
      // Invalid percent-encoding is ignored; fall back to filename= or caller name.
    }
  }
  const quoted = /filename\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(header);
  if (quoted) {
    return quoted[1].replace(/\\(.)/g, '$1');
  }
  const unquoted = /filename\s*=\s*([^;]+)/i.exec(header);
  if (!unquoted) {
    return null;
  }
  return unquoted[1].trim();
}

function sanitizeDownloadFilename(raw: string | null | undefined): string | null {
  if (raw == null) {
    return null;
  }
  const segments = raw.split(/[/\\]/);
  const last = segments[segments.length - 1] ?? '';
  let cleaned = '';
  for (const char of last) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127) {
      continue;
    }
    cleaned += char;
  }
  cleaned = cleaned.trim();
  return cleaned === '' ? null : cleaned;
}

function resolveDownloadFilename(
  contentDisposition: string | null,
  fallbackName: string | undefined,
): string {
  return (
    sanitizeDownloadFilename(parseContentDispositionFilename(contentDisposition)) ??
    sanitizeDownloadFilename(fallbackName) ??
    'download'
  );
}
