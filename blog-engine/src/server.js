import http from 'node:http';
import { createPool, migrate } from './db.js';
import { createHandler } from './api.js';
import { createScheduler } from './scheduler.js';
import { JOBS, alert } from './jobs.js';

const db = createPool();
await migrate(db);
const scheduler = createScheduler({ db, jobs: JOBS, onFailure: (job, msg) => alert(job, msg) });
const server = http.createServer(createHandler({ db, scheduler }));
const port = Number(process.env.PORT) || 8080;
server.listen(port, () => console.log(`blog-engine listening on ${port}`));
if (process.env.SCHEDULER !== 'off') await scheduler.start();

let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  const force = setTimeout(() => process.exit(0), 8000);
  force.unref();
  const drained = Promise.resolve(scheduler.stop()).catch(() => {});
  server.close(() => {
    drained
      .then(() => db.end())
      .catch(() => {})
      .finally(() => {
        clearTimeout(force);
        process.exit(0);
      });
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
