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

/**
 * Where every one of these runs from, pinned rather than inherited.
 *
 * PM2 takes the working directory from wherever `pm2 start` was called, and the
 * scripts below are relative paths, so a start from the wrong shell finds no
 * `node_modules` and says so. The quieter failure is `STORAGE_ROOT`: it is
 * resolved with `path.resolve(process.cwd(), …)`, so a relative one points at a
 * different directory for every process that disagrees about where it is —
 * the web process writes an upload into a folder the transcoder never looks in,
 * and neither of them reports anything wrong.
 *
 * An absolute `STORAGE_ROOT` is the belt to this brace, and worth setting even
 * with this here.
 */
const cwd = __dirname;

module.exports = {
  apps: [
    {
      name: "frame-web",
      cwd,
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
      cwd,
      // Two settings, and both are needed because `.bin/tsx` is a `/bin/sh`
      // shim rather than a Node file.
      //
      // `exec_mode: "fork"` — and `instances` left out, because setting it is
      // what puts PM2 into cluster mode. Cluster forks through Node's own
      // `cluster` module, which can only fork JavaScript; it died instantly and
      // wrote nothing to either log, so the symptom was two workers that had
      // never run and a deadline nobody enforced.
      //
      // `interpreter: "none"` — fork mode alone is not enough. PM2 still
      // `require()`s the script into a Node wrapper, and Node reads the shim's
      // first shell comment as a syntax error. This tells PM2 to execute the
      // file the way a shell would.
      //
      // `frame-web` survived both mistakes only because Next's binary happens
      // to be a real Node file.
      exec_mode: "fork",
      interpreter: "none",
      script: "node_modules/.bin/tsx",
      args: workerArgs("process-review-deadlines.ts"),
      env: { NODE_ENV: "production" },
    },
    {
      name: "frame-transcodes",
      cwd,
      // Needs ffmpeg and ffprobe on PATH, or FFMPEG_PATH and FFPROBE_PATH
      // pointing at them. It is the only process here that shells out.
      exec_mode: "fork",
      interpreter: "none",
      script: "node_modules/.bin/tsx",
      args: workerArgs("process-transcodes.ts"),
      env: { NODE_ENV: "production" },
      // Transcoding holds memory for the length of a job, so a ceiling here is
      // a restart between jobs rather than a killed one.
      max_memory_restart: "2G",
    },
  ],
};
