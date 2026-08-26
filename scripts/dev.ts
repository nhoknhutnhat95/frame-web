import { spawn, type ChildProcess } from "node:child_process";

/**
 * The development server and the background workers, together.
 *
 * They are separate processes in production, and they were separate commands
 * here too — which meant a version could sit queued forever while the screen
 * said its smaller copies were being made, because nobody had started the
 * thing that makes them. A development setup that silently omits half the
 * system teaches the wrong thing about how it works.
 *
 * Production still runs these as its own processes. This is only about not
 * having to know that before anything works.
 */

interface Job {
  name: string;
  command: string;
  args: string[];
}

/**
 * Which interface the dev server listens on. Every one by default, so a phone
 * on the same network can reach it; set DEV_HOST=localhost to keep it private.
 */
const DEV_HOST = process.env.DEV_HOST ?? "0.0.0.0";

const JOBS: Job[] = [
  { name: "next", command: "next", args: ["dev", "-H", DEV_HOST] },
  {
    name: "transcodes",
    command: "tsx",
    args: ["--conditions", "react-server", "scripts/process-transcodes.ts", "--watch"],
  },
  {
    name: "deadlines",
    command: "tsx",
    args: ["--conditions", "react-server", "scripts/process-review-deadlines.ts", "--watch"],
  },
];

const children: ChildProcess[] = [];
let stopping = false;

function start(job: Job): ChildProcess {
  const child = spawn("pnpm", ["exec", job.command, ...job.args], {
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32",
  });

  const prefix = (line: string) => `[${job.name}] ${line}`;
  for (const stream of [child.stdout, child.stderr]) {
    stream?.setEncoding("utf8");
    // Prefixed line by line, so three streams in one terminal stay readable.
    stream?.on("data", (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim()) process.stdout.write(`${prefix(line)}\n`);
      }
    });
  }

  child.on("exit", (code) => {
    if (stopping) return;
    // The dev server going down should take everything with it; a worker
    // crashing should not stop you working.
    if (job.name === "next") {
      process.stdout.write(`[dev] next exited (${code}), stopping\n`);
      shutdown(code ?? 0);
    } else {
      process.stdout.write(`[dev] ${job.name} exited (${code}); restart with pnpm dev\n`);
    }
  });

  return child;
}

function shutdown(code: number): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exit(code);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => shutdown(0));
}

for (const job of JOBS) children.push(start(job));
