import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const elementPickerScript = readFileSync(new URL('./element-picker.js', import.meta.url), 'utf8');
const legacyGreeting = { message: 'Hello from Manao Node.js!' };
const demoPage = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

async function checkDependencies() {
  if (process.env.MANAO_MYSQL_HOST) {
    const { default: mysql } = await import('mysql2/promise');
    const connection = await mysql.createConnection({
      host: process.env.MANAO_MYSQL_HOST, port: Number(process.env.MANAO_MYSQL_PORT ?? '3306'),
      user: process.env.MANAO_MYSQL_USERNAME, password: process.env.MANAO_MYSQL_PASSWORD,
      database: process.env.MANAO_MYSQL_DATABASE, connectTimeout: 1500,
    });
    try { await connection.query({ sql: 'SELECT 1', timeout: 1500 }); } finally { await connection.end(); }
  }
  if (process.env.MANAO_REDIS_HOST) {
    const { createClient } = await import('redis');
    const client = createClient({ socket: { host: process.env.MANAO_REDIS_HOST,
      port: Number(process.env.MANAO_REDIS_PORT ?? '6379'), connectTimeout: 1500, reconnectStrategy: false },
      password: process.env.MANAO_REDIS_PASSWORD });
    client.on('error', () => {});
    try { await client.connect(); await client.ping(); } finally { if (client.isOpen) client.destroy(); }
  }
}

export function createApp(ready = checkDependencies) {
  return createServer(async (request, response) => {
    response.setHeader('Vary', 'Accept');
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (request.url === '/health/ready') {
      try { await ready(); response.end(JSON.stringify({ status: 'ready' })); }
      catch { response.statusCode = 503; response.end(JSON.stringify({ status: 'unavailable' })); }
      return;
    }
    if (request.url === '/manao-element-picker.js') {
      response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.end(elementPickerScript);
      return;
    }
    if (request.url === '/api/demo') { response.end(JSON.stringify(legacyGreeting)); return; }
    if (request.url === '/' && /(?:^|,)\s*text\/html(?:\s*;|\s*,|\s*$)/i.test(request.headers.accept ?? '')) {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.end(demoPage.replace('</body>', '<script type="module" src="/manao-element-picker.js"></script>\n</body>'));
      return;
    }
    if (request.url === '/') { response.end(JSON.stringify(legacyGreeting)); return; }
    response.statusCode = 404; response.end(JSON.stringify({ error: 'Not found' }));
  });
}
