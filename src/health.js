import http from 'node:http';

export function startHealthServer({ port, getBotStatus, logger = console }) {
  const server = http.createServer((request, response) => {
    let pathname = '/';
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    } catch {
      pathname = '/';
    }

    if (request.method === 'GET' && (pathname === '/' || pathname === '/health')) {
      const body = JSON.stringify({
        ok: true,
        service: 'blox-vault',
        bot: getBotStatus(),
        uptimeSeconds: Math.floor(process.uptime()),
      });
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      response.end(body);
      return;
    }

    response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });

  server.on('error', (error) => {
    logger.error(`[health] Server error: ${error.message}`);
  });

  server.listen(port, '0.0.0.0', () => {
    logger.log(`[health] Listening on port ${port}.`);
  });

  return server;
}
