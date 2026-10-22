// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TIME_FORMAT_ICON, VideoControls } from "@/components/review/video-controls";
import { FIT } from "@/lib/player-zoom";
import { TIME_FORMATS, type TimeFormat } from "@/lib/constants";
import type { AssetDto } from "@/types/dto";

/**
 * The menu that changes how the player counts time.
 *
 * Each way of reading it has a picture beside its name, in one column, and the
 * one in use is ticked at the far end of its row.
 */

const asset = {
  kind: "video",
  fps: 25,
  durationMs: 10_000,
  renditions: [],
  originalPlayable: true,
  isVariableFrameRate: false,
} as unknown as AssetDto;

function controls(timeFormat: TimeFormat) {
  const onTimeFormatChange = vi.fn();
  const none = () => undefined;
  render(
    <TooltipProvider>
      <VideoControls
        quality={null}
        onQualityChange={none}
        zoom={FIT}
        onZoomChange={none}
        guides="off"
        onGuidesChange={none}
        onDownloadStill={none}
        onSetThumbnail={none}
        isSavingThumbnail={false}
        canSetThumbnail={false}
        asset={asset}
        currentTimeMs={0}
        durationMs={10_000}
        bufferedEndMs={0}
        isPlaying={false}
        volume={1}
        isMuted={false}
        playbackRate={1}
        isLooping={false}
        isFullscreen={false}
        timeFormat={timeFormat}
        comments={[]}
        selectedCommentId={null}
        onTogglePlay={none}
        onSeek={none}
        onVolumeChange={none}
        onToggleMute={none}
        onRateChange={none}
        onToggleLoop={none}
        onToggleFullscreen={none}
        onTimeFormatChange={onTimeFormatChange}
        onSelectComment={none}
      />
    </TooltipProvider>,
  );
  return { onTimeFormatChange };
}

afterEach(cleanup);

describe("choosing how time is shown", () => {
  it("gives every way of reading time a picture of its own", () => {
    const icons = TIME_FORMATS.map((format) => TIME_FORMAT_ICON[format]);
    expect(icons.every(Boolean)).toBe(true);
    expect(new Set(icons).size).toBe(TIME_FORMATS.length);
  });

  it("draws the pictures beside the names, and ticks the one in use at the end", async () => {
    const { onTimeFormatChange } = controls("frames");

    await userEvent.click(screen.getByRole("button", { name: /^Định dạng thời gian/ }));
    const menu = await screen.findByRole("menu");
    const rows = within(menu).getAllByRole("menuitem");

    expect(rows.map((row) => row.textContent)).toEqual(["Khung hình", "Thường", "Timecode"]);
    for (const [index, name] of ["film", "clock", "clapperboard"].entries()) {
      const svgs = rows[index].querySelectorAll("svg");
      // The picture first, the tick last.
      expect(svgs[0].classList.contains(`lucide-${name}`), name).toBe(true);
      expect(svgs[svgs.length - 1].classList.contains("lucide-check"), name).toBe(true);
    }
    const ticked = rows.map((row) =>
      row.querySelector(".lucide-check")?.classList.contains("opacity-100"),
    );
    expect(ticked).toEqual([true, false, false]);

    await userEvent.click(rows[2]);
    expect(onTimeFormatChange).toHaveBeenCalledWith("timecode");
  });
});
