import { buildApp } from './app.js';
import { migrate } from './db/index.js';

const port = Number(process.env.PORT ?? 4000);
// Bind to all interfaces in production so a container/host can reach the API.
// Locally we keep it on loopback unless HOST is set explicitly.
const host = process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');

migrate();
const app = await buildApp();
await app.listen({ port, host });
console.log(`GenServe OS API listening on http://${host}:${port}`);

// Let the platform stop us cleanly (SIGTERM on redeploy) instead of dropping
// in-flight requests and leaving the SQLite WAL unflushed.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    app.close().then(
      () => process.exit(0),
      () => process.exit(1)
    );
  });
}
