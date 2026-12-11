// Scroll videos are often downloaded with fetch() and played from a blob: URL
// (Apple does this), so the <video> element's src says nothing about where the
// file came from. An init script records each blob's size and type as the page
// creates it; this matches that record back to a downloaded response.

export interface BlobInfo {
  size?: number;
  type?: string;
  mediaSource?: boolean; // streamed in segments through MediaSource: no single file exists
}

/** Runs in every captured page before its own scripts. Self-contained. */
export const BLOB_TRACKER = `(() => {
  const create = URL.createObjectURL;
  const seen = (window.__clonerBlobs = {});
  const streams = (window.__clonerStreams = {});
  const urlOf = new WeakMap();
  URL.createObjectURL = function (obj) {
    const url = create.call(URL, obj);
    try {
      if (typeof MediaSource !== "undefined" && obj instanceof MediaSource) {
        seen[url] = { mediaSource: true };
        urlOf.set(obj, url);
      } else {
        seen[url] = { size: obj.size, type: obj.type };
      }
    } catch {}
    return url;
  };
  // Keep a copy of every segment a streamed (MediaSource) video appends, so the
  // init segment plus media segments can be saved as one playable file.
  if (typeof MediaSource !== "undefined") {
    const addBuffer = MediaSource.prototype.addSourceBuffer;
    MediaSource.prototype.addSourceBuffer = function (mime) {
      const buffer = addBuffer.call(this, mime);
      const url = urlOf.get(this);
      if (url) {
        const track = { mime, chunks: [], bytes: 0 };
        (streams[url] = streams[url] || []).push(track);
        const append = buffer.appendBuffer;
        buffer.appendBuffer = function (data) {
          try {
            if (track.bytes < 80e6) {
              const view = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
              track.chunks.push(view.slice());
              track.bytes += view.length;
            }
          } catch {}
          return append.call(this, data);
        };
      }
      return buffer;
    };
  }
})();`;

export interface Candidate {
  url: string;
  bytes: number;
  kind: string; // "video", "image", ... from sniffing the body
}

/** The one downloaded video with exactly the blob's size, or undefined if none or several match. */
export function matchBlob(info: BlobInfo | null | undefined, candidates: Candidate[]): string | undefined {
  if (!info || info.mediaSource || !info.size) return undefined;
  const matches = candidates.filter((c) => c.bytes === info.size && c.kind === "video");
  return matches.length === 1 ? matches[0].url : undefined;
}

/** Problem text for a blob video that could not be traced to a file. */
export function blobProblem(src: string, info: BlobInfo | null | undefined): string {
  if (info?.mediaSource) return `Scroll video ${src} is streamed in segments (MediaSource) and no segments could be recorded (the browser may not support its codec). Export it from the source or record it with a screen capture.`;
  return `Scroll video ${src} plays from a blob and no downloaded file matched it${info?.size ? ` (${info.size} bytes)` : ""}. Find the original file in the network panel.`;
}

/** File extension for a streamed track's MIME type ("video/mp4; codecs=..." -> "mp4"). */
export function streamExtension(mime: string): string {
  return /webm/i.test(mime) ? "webm" : "mp4";
}

/** The video track among a stream's tracks (audio is dropped), preferring the one with the most data. */
export function pickVideoTrack<T extends { mime: string; bytes: number }>(tracks: T[]): T | undefined {
  return tracks.filter((t) => /^video\//i.test(t.mime) && t.bytes > 0).sort((a, b) => b.bytes - a.bytes)[0];
}
