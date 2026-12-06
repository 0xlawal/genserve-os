import { buildApp } from './app.js';
import { migrate } from './db/index.js';

const port = Number(process.env.PORT ?? 4000);

migrate();
const app = await buildApp();
await app.listen({ port, host: '127.0.0.1' });
console.log(`GenServe OS API listening on http://127.0.0.1:${port}`);