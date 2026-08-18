import "server-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Runs an external binary with an explicit argument array.
 *
 * `execFile` never spawns a shell, so a filename containing quotes, semicolons
 * or backticks is passed through as a single argument and can never be
 * interpreted as a command. Do not replace this with `exec`.
 */
export interface RunResult {
  stdout: string;
  stderr: string;
}

export async function runCommand(
  file: string,
  args: string[],
  options: { timeoutMs?: number; maxBufferBytes?: number } = {},
): Promise<RunResult> {
  const { stdout, stderr } = await execFileAsync(file, args, {
    timeout: options.timeoutMs ?? 30_000,
    maxBuffer: options.maxBufferBytes ?? 8 * 1024 * 1024,
    windowsHide: true,
  });
  return { stdout: String(stdout), stderr: String(stderr) };
}
