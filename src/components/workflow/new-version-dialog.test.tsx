// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewVersionDialog } from "@/components/workflow/new-version-dialog";

/**
 * A file picked inside the upload dialog is read the way the server will treat
 * it: with transcoding off (D162), a file that would be copied is told the
 * original is what plays, not that a copy is coming.
 */

const { describeCodec } = vi.hoisted(() => ({ describeCodec: vi.fn() }));
vi.mock("@/lib/media-probe", () => ({ describeCodec }));

afterEach(() => {
  cleanup();
  describeCodec.mockReset();
});

function pick(transcode: boolean) {
  render(
    <NewVersionDialog
      open
      onOpenChange={vi.fn()}
      projectId="project"
      videos={[]}
      tags={[]}
      transcode={transcode}
      onEnqueue={vi.fn()}
    />,
  );
  const file = new File(["x"], "cut.mov", { type: "video/quicktime" });
  fireEvent.change(screen.getByLabelText("Tệp"), { target: { files: [file] } });
  return file;
}

describe("a file picked in the upload dialog", () => {
  it("is read with transcoding off when the server has it off", async () => {
    describeCodec.mockResolvedValue({
      verdict: "transcode",
      message: "Máy chủ đang tắt transcode",
    });
    const file = pick(false);

    expect(describeCodec).toHaveBeenCalledWith(file, { transcode: false });
    expect(await screen.findByRole("alert")).toHaveTextContent("Máy chủ đang tắt transcode");
  });

  it("is read with transcoding on otherwise", () => {
    describeCodec.mockResolvedValue(null);
    const file = pick(true);

    expect(describeCodec).toHaveBeenCalledWith(file, { transcode: true });
  });
});
