import { afterEach, describe, expect, it, vi } from "vitest";
import { finishUpload, startUpload, type UploadProgress } from "@/lib/upload-client";

/**
 * Finishing an upload when the answer may not come back.
 *
 * `fetch` is replaced by a script: each call takes the next step, and a test
 * fails if the client asks for something the script did not expect. The steps
 * are what the server and the gateway in front of it actually say — the
 * gateway's 524 an HTML page, the app's refusals JSON with a code.
 */

type Step = { expect: string; respond: () => Response | Promise<Response> };

const asset = { id: "asset-1", status: "ready" };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refusal = (status: number, code: string, message = "Từ chối") =>
  json(status, { error: { code, message } });
const gatewayTimeout = () =>
  new Response("<!DOCTYPE html><title>524: A timeout occurred</title>", {
    status: 524,
    headers: { "Content-Type": "text/html" },
  });
const session = (status: string) => json(200, { uploadId: "u1", status });

const COMPLETE = "POST /api/uploads/u1/complete";
const STATUS = "GET /api/uploads/u1";

function script(steps: Step[]) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${url}`;
    calls.push(call);
    const step = steps.shift();
    if (!step) throw new Error(`Unscripted request: ${call}`);
    expect(call).toBe(step.expect);
    return step.respond();
  });
  return calls;
}

const quick = { pollMs: 1, waitMs: 5_000 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("finishing an upload", () => {
  it("returns the asset straight away when the answer arrives", async () => {
    const calls = script([{ expect: COMPLETE, respond: () => json(200, asset) }]);
    await expect(finishUpload("u1", new AbortController().signal, quick)).resolves.toEqual(asset);
    expect(calls).toEqual([COMPLETE]);
  });

  it("keeps going when the gateway stops waiting, until the server has finished", async () => {
    const calls = script([
      { expect: COMPLETE, respond: gatewayTimeout },
      { expect: STATUS, respond: () => session("assembling") },
      // Still at work from the first request: the app says so, and it is asked again.
      { expect: COMPLETE, respond: () => refusal(409, "UPLOAD_SESSION_STATE") },
      { expect: STATUS, respond: () => session("completed") },
      { expect: COMPLETE, respond: () => json(200, asset) },
    ]);

    await expect(finishUpload("u1", new AbortController().signal, quick)).resolves.toEqual(asset);
    expect(calls.filter((call) => call === COMPLETE)).toHaveLength(3);
  });

  it("asks again when the request never reached the server", async () => {
    script([
      {
        expect: COMPLETE,
        respond: () => {
          throw new TypeError("Failed to fetch");
        },
      },
      // Still where the chunks left it: nothing started, so this call starts it.
      { expect: STATUS, respond: () => session("uploading") },
      { expect: COMPLETE, respond: () => json(200, asset) },
    ]);

    await expect(finishUpload("u1", new AbortController().signal, quick)).resolves.toEqual(asset);
  });

  it("treats the other gateway failures the same way", async () => {
    for (const status of [502, 503, 504, 522]) {
      script([
        { expect: COMPLETE, respond: () => new Response("Bad gateway", { status }) },
        { expect: STATUS, respond: () => session("completed") },
        { expect: COMPLETE, respond: () => json(200, asset) },
      ]);
      await expect(finishUpload("u1", new AbortController().signal, quick)).resolves.toEqual(asset);
    }
  });

  it("reports a refusal from the app at once, without asking again", async () => {
    const calls = script([
      {
        expect: COMPLETE,
        respond: () => refusal(409, "UPLOAD_INCOMPLETE", "Còn thiếu mảnh 3"),
      },
    ]);

    await expect(finishUpload("u1", new AbortController().signal, quick)).rejects.toThrow(
      "Còn thiếu mảnh 3",
    );
    expect(calls).toEqual([COMPLETE]);
  });

  it("stops when the server has given up on the file, and says where the reason is", async () => {
    script([
      { expect: COMPLETE, respond: gatewayTimeout },
      { expect: STATUS, respond: () => session("error") },
    ]);

    await expect(finishUpload("u1", new AbortController().signal, quick)).rejects.toThrow(
      /Lý do hiện trên thẻ nội dung/,
    );
  });

  it("gives up after the wait, saying the server may still finish", async () => {
    const steps: Step[] = [];
    for (let index = 0; index < 50; index += 1) {
      steps.push({ expect: COMPLETE, respond: gatewayTimeout });
      steps.push({ expect: STATUS, respond: () => session("assembling") });
    }
    script(steps);

    await expect(
      finishUpload("u1", new AbortController().signal, { pollMs: 1, waitMs: 20 }),
    ).rejects.toThrow(/vẫn đang xử lý/);
  });

  it("stops waiting when the upload is cancelled", async () => {
    script([{ expect: COMPLETE, respond: gatewayTimeout }]);
    const controller = new AbortController();

    const finishing = finishUpload("u1", controller.signal, { pollMs: 60_000, waitMs: 120_000 });
    setTimeout(() => controller.abort(), 10);

    await expect(finishing).rejects.toMatchObject({ name: "CancelledError" });
  });
});

/**
 * Which card an upload fills (D163). A new card is only made when the session
 * opens, so the upload learns it from the answer and says it on every report
 * after, for the card to show how far it has got.
 */
describe("an upload that makes a new card", () => {
  it("says which card it fills from the moment the server made it", async () => {
    script([
      {
        expect: "POST /api/uploads",
        respond: () =>
          json(201, {
            uploadId: "u1",
            assetId: "asset-1",
            chunkSize: 4,
            totalChunks: 1,
            receivedChunks: [],
            receivedBytes: 0,
            status: "created",
            expiresAt: "2026-11-05T00:00:00.000Z",
            videoId: "card-1",
          }),
      },
      { expect: "PUT /api/uploads/u1/chunks/0", respond: () => json(200, {}) },
      { expect: COMPLETE, respond: () => json(200, asset) },
    ]);
    const reports: UploadProgress[] = [];

    const handle = startUpload({
      file: new File(["abc"], "cut.mp4", { type: "video/mp4" }),
      projectId: "project-1",
      options: { videoTitle: "Cut" },
      onProgress: (progress) => reports.push(progress),
    });
    await handle.promise;

    expect(reports[0]).toMatchObject({ phase: "preparing", videoId: null });
    const afterOpening = reports.slice(1);
    expect(afterOpening.map((report) => report.phase)).toContain("uploading");
    expect(afterOpening.every((report) => report.videoId === "card-1")).toBe(true);
  });
});
