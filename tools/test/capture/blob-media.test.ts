import { describe, expect, it } from "vitest";
import { blobProblem, BLOB_TRACKER, matchBlob, pickVideoTrack, streamExtension } from "../../capture/blob-media.ts";

const candidates = [
  { url: "https://a.com/hero.mp4", bytes: 5000, kind: "video" },
  { url: "https://a.com/poster.jpg", bytes: 7000, kind: "image" },
  { url: "https://a.com/x.mp4", bytes: 7000, kind: "video" },
  { url: "https://a.com/y.mp4", bytes: 7000, kind: "video" },
];

describe("matchBlob", () => {
  it("finds the one downloaded video with the blob's exact size", () => {
    expect(matchBlob({ size: 5000, type: "video/mp4" }, candidates)).toBe("https://a.com/hero.mp4");
  });

  it("gives up on ambiguous, missing, non-video and streamed blobs", () => {
    expect(matchBlob({ size: 7000 }, candidates)).toBeUndefined();
    expect(matchBlob({ size: 1 }, candidates)).toBeUndefined();
    expect(matchBlob({ mediaSource: true }, candidates)).toBeUndefined();
    expect(matchBlob(null, candidates)).toBeUndefined();
    expect(matchBlob({ size: 0 }, candidates)).toBeUndefined();
  });
});

describe("blobProblem", () => {
  it("explains streamed and unmatched videos", () => {
    expect(blobProblem("blob:x", { mediaSource: true })).toContain("streamed in segments (MediaSource)");
    expect(blobProblem("blob:x", { size: 12 })).toContain("no downloaded file matched it (12 bytes)");
    expect(blobProblem("blob:x", null)).toMatch(/matched it\. Find/);
  });
});

describe("BLOB_TRACKER", () => {
  it("records blob size and type when the page creates an object URL", () => {
    const g = globalThis as unknown as { window: Record<string, unknown>; MediaSource?: unknown };
    const original = URL.createObjectURL;
    g.window = {};
    try {
      new Function(BLOB_TRACKER)();
      const url = URL.createObjectURL(new Blob(["abc"], { type: "video/mp4" }));
      expect((g.window.__clonerBlobs as Record<string, unknown>)[url]).toEqual({ size: 3, type: "video/mp4" });
    } finally {
      URL.createObjectURL = original;
      delete (g as { window?: unknown }).window;
    }
  });
});

describe("streamed video helpers", () => {
  it("picks the largest video track and names the file by container", () => {
    const tracks = [{ mime: "audio/mp4", bytes: 900 }, { mime: 'video/mp4; codecs="avc1"', bytes: 500 }, { mime: "video/mp4", bytes: 800 }, { mime: "video/webm", bytes: 0 }];
    expect(pickVideoTrack(tracks)).toEqual({ mime: "video/mp4", bytes: 800 });
    expect(pickVideoTrack([{ mime: "audio/mp4", bytes: 9 }])).toBeUndefined();
    expect(streamExtension('video/webm; codecs="vp9"')).toBe("webm");
    expect(streamExtension("video/mp4")).toBe("mp4");
  });
});
