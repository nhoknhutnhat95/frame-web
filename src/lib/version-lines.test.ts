import { describe, expect, it } from "vitest";
import {
  kindsThatWouldStartALine,
  nextNumberOnLine,
  startsALine,
  type VersionOnALine,
} from "@/lib/version-lines";

/**
 * Which line an upload joins, and whether joining it is a revision.
 *
 * The card menu and the upload dialog both ask this. They used to work it out
 * separately and disagreed: the menu offered "Add video, audio, image" and the
 * dialog it opened called the same upload a new version and demanded to know
 * what had changed about a cut that did not exist yet.
 */
const script: VersionOnALine = { kind: "script", versionNumber: 1 };

describe("numbering a line", () => {
  it("starts every kind at one, whatever else the card holds", () => {
    expect(nextNumberOnLine([script], "video")).toBe(1);
    expect(nextNumberOnLine([script], "audio")).toBe(1);
    // The script's own line carries on from where it got to.
    expect(nextNumberOnLine([script], "script")).toBe(2);
  });

  it("counts from the highest reached, not from how many survive", () => {
    const cuts: VersionOnALine[] = [
      { kind: "video", versionNumber: 1 },
      { kind: "video", versionNumber: 3 },
    ];
    expect(nextNumberOnLine(cuts, "video")).toBe(4);
  });
});

describe("starting a line versus revising one", () => {
  it("calls the first of a kind a start", () => {
    expect(startsALine([script], "video")).toBe(true);
    expect(startsALine([script], "script")).toBe(false);
  });

  it("names the kinds a card is waiting for", () => {
    // Script approved, nothing shot: the card wants the work, not a revision.
    expect(kindsThatWouldStartALine(["video", "audio", "image"], [script])).toEqual([
      "video",
      "audio",
      "image",
    ]);
  });

  it("says nothing when an open line already has something on it", () => {
    // A cut in draft: the next video is a revision of it, so the card is not
    // waiting to be started even though it would also take a first sound.
    const withCut = [script, { kind: "video" as const, versionNumber: 1 }];
    expect(kindsThatWouldStartALine(["video", "audio", "image"], withCut)).toBeNull();
  });

  it("says nothing when only the script line is open", () => {
    // Nothing may be made until the script is approved, so the only upload
    // available is a rewrite — which is a revision, not a start.
    expect(kindsThatWouldStartALine(["script"], [script])).toBeNull();
  });

  it("keeps the declared order rather than the order versions arrived in", () => {
    expect(kindsThatWouldStartALine(["image", "video"], [script])).toEqual(["video", "image"]);
  });
});
