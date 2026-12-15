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

/**
 * Pings the service /health endpoint on a timer so Render free web services
 * do not spin down from idle traffic.
 */
export function startKeepAlive({
  url,
  intervalMs = 10 * 60_000,
  logger = console,
  fetchImpl = fetch,
}) {
  const base = String(url ?? '').trim();
  if (!base) {
    return () => {};
  }
  const target = `${base.replace(/\/+$/, '')}/health`;
  const ping = async () => {
    try {
      const response = await fetchImpl(target);
      if (!response.ok) {
        logger.warn(`[keepalive] Ping to ${target} returned ${response.status}.`);
      }
    } catch (error) {
      logger.warn(`[keepalive] Ping to ${target} failed: ${error.message}`);
    }
  };
  const timer = setInterval(() => {
    void ping();
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
