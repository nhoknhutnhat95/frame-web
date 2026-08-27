// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hideBehindNotFound } from "@/server/permissions/permission-service";
import { AppError, ERROR_CODES } from "@/lib/errors";

/**
 * Folding "not yours" into "not there".
 *
 * A video in another tenant has to look exactly like one that does not exist,
 * or the difference between the two answers becomes a way to enumerate ids.
 * What matters here is the restraint: the first version of this was a
 * `.catch()` that swallowed everything, which also turned "you are not signed
 * in" into a dead end and would have reported a database outage as a missing
 * video.
 */

const hide = <T>(load: () => Promise<T>) =>
  hideBehindNotFound(load, ERROR_CODES.ASSET_NOT_FOUND, "Không tìm thấy nội dung");

describe("hideBehindNotFound", () => {
  it("passes a success through untouched", async () => {
    await expect(hide(async () => "the video")).resolves.toBe("the video");
  });

  it("turns a refusal into a not-found", async () => {
    // 403 would otherwise confirm the resource is real.
    const error = await hide(async () => {
      throw new AppError(ERROR_CODES.FORBIDDEN, "Not your project", 403);
    }).catch((caught: unknown) => caught as AppError);

    expect(error.status).toBe(404);
    expect(error.code).toBe(ERROR_CODES.ASSET_NOT_FOUND);
    expect(error.message).toBe("Không tìm thấy nội dung");
  });

  it("rewrites another resource's not-found to this one's", async () => {
    const error = await hide(async () => {
      throw new AppError(ERROR_CODES.PROJECT_NOT_FOUND, "Không tìm thấy dự án", 404);
    }).catch((caught: unknown) => caught as AppError);

    // The reader asked for a video, so that is what is missing.
    expect(error.code).toBe(ERROR_CODES.ASSET_NOT_FOUND);
  });

  it("lets a 401 through, so signing in stays the answer", async () => {
    const error = await hide(async () => {
      throw new AppError(ERROR_CODES.UNAUTHORIZED, "Authentication required", 401);
    }).catch((caught: unknown) => caught as AppError);

    expect(error.status).toBe(401);
    expect(error.message).toBe("Authentication required");
  });

  it("lets a real failure through with its own message", async () => {
    // A database outage reported as "Không tìm thấy nội dung" would send whoever is
    // debugging it in exactly the wrong direction.
    const error = await hide(async () => {
      throw new Error("connection refused");
    }).catch((caught: unknown) => caught as Error);

    expect(error).not.toBeInstanceOf(AppError);
    expect(error.message).toBe("connection refused");
  });

  it("lets a conflict and a rate limit through", async () => {
    for (const status of [409, 410, 429]) {
      const error = await hide(async () => {
        throw new AppError(ERROR_CODES.CONFLICT, "Something else", status);
      }).catch((caught: unknown) => caught as AppError);

      expect(error.status, String(status)).toBe(status);
    }
  });
});
