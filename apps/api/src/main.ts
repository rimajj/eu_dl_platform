import { buildServer } from './server.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import { startScheduler } from './services/scheduler.js';

if (process.env.MIGRATE_ON_START !== 'false') await migrate();
const app = await buildServer();
await app.listen({ port: config.port, host: '0.0.0.0' });
startScheduler(app.log);
