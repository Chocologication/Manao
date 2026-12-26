// Bound patterns to one line. Discard the whole line so that formatting variations
// cannot accidentally retain the tail of a matched credential.
const privateBegin = /-----BEGIN (?:[A-Z0-9-]+ ){0,4}PRIVATE KEY(?: BLOCK)?-----/i;
const privateEnd = /-----END (?:[A-Z0-9-]+ ){0,4}PRIVATE KEY(?: BLOCK)?-----/i;
const secretPatterns = [
  /\b(?:sk[-_]|rk_live_|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|hf_|npm_|AIza|AKIA|ASIA|ya29\.)[A-Za-z0-9._-]{8,}/i,
  /\beyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]{4,}/,
  /\b(?:bearer|basic)\s+[A-Za-z0-9+_.~/-]{6,}/i,
  /\/\/[^/\s@?#:]*:[^/\s@?#]+@/,
  /(?:^|[^a-z0-9])(?:(?:api|private|credential|secret|access|signing|encryption)[ _-]?key(?:[ _-]?id)?|(?:client|app|api)[ _-]?secret|(?:auth|access|refresh|session|id|bearer|security|csrf|personal[ _-]?access)[ _-]?token|token|secret|password|passwd|pwd|passphrase|credentials?|authorization|(?:set-)?cookie|session[ _-]?id|signature|私钥|口令|密码|密钥)["']?\s*(?::=|=>|[:=：])\s*\S/i,
  /(?:^|[^a-z0-9])(?:[a-z][a-z0-9]*[_-])*(?:api[ _-]?key|(?:client|app|api)[ _-]?secret|(?:auth|access|refresh|session|security|csrf|personal[ _-]?access)[ _-]?token|secret(?:[_-]access[_-]key)?|password|passwd|pwd|passphrase|credentials?|token|authorization|cookie|session[_-]?id|signature)(?:[_-][a-z0-9]+)*["']?\s*(?::=|=>|[:=：])\s*\S/i,
  /(?:^|\s)--(?:api-key|password|token|secret|client-secret)\s+\S/i,
  /(?:^|[^a-z0-9])(?:pgpassword|mysql_pwd|redis_password|database_url|mongodb_uri|jdbc_url)["']?\s*(?::=|=>|[:=：])\s*\S/i,
  /[?&](?:key|sig|auth|code)=[^&\s]+/i,
];
const separator = /\r\n|[\n\r\u2028\u2029]/;
const hasSecret = (line: string) => secretPatterns.some(pattern => pattern.test(line));

export function containsSensitiveText(text: string): boolean {
  return text.split(separator).some(line => privateBegin.test(line) || privateEnd.test(line) || hasSecret(line));
}

export function redactSensitiveText(text: string): string {
  return filterLines(text, hasSecret);
}

// Only source code can contain these bindings. Keep checking the rest of each line,
// including defaults and comments. Never relax prompt, diagnostic or log filtering.
export function redactReplaySource(path: string, text: string): string {
  if (!/\.[cm]?[jt]sx?$/i.test(path)) return redactSensitiveText(text);
  const cleaned = text.replace(/\?token=[^'"\s\\]+(?=['"])/gi, '?redacted');
  return filterLines(cleaned, line => hasSecret(line
    .replace(/\bpassword\s*:\s*process\.env\.[A-Z_][A-Z0-9_]*(?=\s*[,}])/g, '')
    .replace(/\bsessionId\s*[:=]\s*(?:activeSession|(['"])[a-f0-9]\1\.repeat\(\d+\))(?=\s*[,}])/g, '')));
}

function filterLines(text: string, sensitive: (line: string) => boolean): string {
  const safe: string[] = [];
  let inKey = false;
  let removed = false;
  for (const line of text.split(separator)) {
    if (privateBegin.test(line)) inKey = true;
    if (privateEnd.test(line)) {
      inKey = false;
      removed = true;
      continue;
    }
    // An incomplete block is redacted through EOF. Never export a partial key.
    if (inKey || sensitive(line)) removed = true;
    else safe.push(line);
  }
  return removed ? safe.join('\n') : text;
}
