import { describe, expect, it } from 'vitest';
import { containsSensitiveText, redactSensitiveText } from './studioPrivacy';

describe('studioPrivacy', () => {
  it.each([
    'OPENAI_API_KEY=example-value',
    'export MANAO_AI_CREDENTIAL_KEY="example-value"',
    'AWS_SECRET_ACCESS_KEY=example-value',
    'GOOGLE_API_KEY=example-value',
    'AZURE_CLIENT_SECRET=example-value',
    'JWT_SECRET=example-value',
    'SENTRY_AUTH_TOKEN=example-value',
    'PGPASSWORD=example-value',
    'const apiKey = "example-value";',
    'const clientSecret: "example-value"',
    'ENV DB_PASSWORD=example-value',
    'query?access_token=example-value',
    '{"refreshToken": "example-value"}',
    'Authorization: Bearer example-value',
    'Cookie: sid=example-value',
    'X-API-Key: example-value',
    'curl --token example-value',
    'postgresql://alice:example-value@db.local/project',
    'http://alice:p%40ss@localhost/',
    'API 密钥：example-value',
    'export sk-' + 'sample'.repeat(4),
    'token ghp_' + 'sample'.repeat(4),
    'eyJleGFtcGxl.eyJ0ZXN0.eGFtcGxl',
  ])('drops the whole matching line for %s', source => {
    const text = ['running test', source, 'done'].join('\r\n');
    expect(containsSensitiveText(text)).toBe(true);
    expect(redactSensitiveText(text)).toBe('running test\ndone');
  });

  it.each(['', 'RSA ', 'EC ', 'OPENSSH ', 'ENCRYPTED ', 'PGP '])('drops a complete %sprivate key block', kind => {
    const label = kind + 'PRIVATE KEY' + (kind === 'PGP ' ? ' BLOCK' : '');
    const source = ['header', '-----BEGIN ' + label + '-----', 'private body', '-----END ' + label + '-----', 'footer'].join('\n');
    expect(containsSensitiveText(source)).toBe(true);
    expect(redactSensitiveText(source)).toBe('header\nfooter');
  });

  it('excludes the rest of a truncated private key', () => {
    expect(redactSensitiveText('safe\n-----BEGIN PRIVATE KEY-----\nbody\nunclosed')).toBe('safe');
  });

  it('preserves ordinary code, links, public keys, UTF-8 and line endings', () => {
    const source = 'const count = 42;\r\n请说明如何保护 API Key。\r\nhttps://manao.local:4183/assets/app.css\r\n-----BEGIN PUBLIC KEY-----';
    expect(containsSensitiveText(source)).toBe(false);
    expect(redactSensitiveText(source)).toBe(source);
  });
});
