/**
 * PM2 processes for a plain Ubuntu deployment.
 *
 *   pnpm install --frozen-lockfile
 *   pnpm build
 *   pnpm db:indexes          <- nothing else runs this; see below
 *   pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
 *
 * Three processes, not one. The two workers are what make the product's rules
 * true rather than drawn: an unanswered review auto-approves because a process
 * is awake to notice, and an upload gets its lighter copies because another one
 * is. A web server with neither of them looks completely healthy.
 *
 * Environment comes from `.env` in this directory. Next loads it for the web
 * process; the workers load it themselves through dotenv. Only NODE_ENV is set
 * here, because it decides things — `set-default-passwords` refuses to run
 * under production, and the auth rate limits tighten.
 *
 * On every deploy, restart all three. A worker holds the code it loaded when it
 * started: change a review deadline, restart only the web process, and the
 * screen will call a version overdue while the worker sweeps for a timeout that
 * no longer exists — with a heartbeat reading "ok" throughout. The admin
 * worker page exists to catch exactly that, and says so when it happens.
 */

/**
 * `--conditions react-server` is not optional for the workers.
 *
 * The services they import are marked `server-only`, which resolves through
 * that condition. Without it the first import throws, and the process dies
 * before it does anything worth reading in a log.
 */
const workerArgs = (script) => `--conditions react-server scripts/${script} --watch`;

module.exports = {
  apps: [
    {
      name: "frame-web",
      // The binary rather than `pnpm start`, so PM2 supervises the server
      // itself instead of a package manager that would sit between them.
      script: "node_modules/next/dist/bin/next",
      args: `start --port ${process.env.PORT || 3000}`,
      env: { NODE_ENV: "production" },
      // One process. The upload sessions and the worker claims are coordinated
      // in Mongo, so more would be safe — but this is a small installation and
      // a second copy buys nothing until the first one is busy.
      instances: 1,
      max_memory_restart: "1G",
    },
    {
      name: "frame-deadlines",
      script: "node_modules/.bin/tsx",
      args: workerArgs("process-review-deadlines.ts"),
      env: { NODE_ENV: "production" },
      instances: 1,
    },
    {
      name: "frame-transcodes",
      // Needs ffmpeg and ffprobe on PATH, or FFMPEG_PATH and FFPROBE_PATH
      // pointing at them. It is the only process here that shells out.
      script: "node_modules/.bin/tsx",
      args: workerArgs("process-transcodes.ts"),
      env: { NODE_ENV: "production" },
      instances: 1,
      // Transcoding holds memory for the length of a job, so a ceiling here is
      // a restart between jobs rather than a killed one.
      max_memory_restart: "2G",
    },
  ],
};
