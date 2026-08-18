"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Samples the video element's playback state at a fixed, modest rate.
 *
 * Playback fires `timeupdate` a few times a second and paints 60 times a
 * second; re-rendering React at either rate would make the review page crawl.
 * This uses `requestVideoFrameCallback` when available (frame-accurate, and it
 * pauses itself when the video does), falling back to rAF, and only commits a
 * new snapshot when a value the UI actually shows has changed.
 */

const SAMPLE_INTERVAL_MS = 100; // ~10 updates per second

export interface VideoClock {
  currentTimeMs: number;
  durationMs: number;
  bufferedEndMs: number;
  isPlaying: boolean;
  isSeeking: boolean;
}

const INITIAL: VideoClock = {
  currentTimeMs: 0,
  durationMs: 0,
  bufferedEndMs: 0,
  isPlaying: false,
  isSeeking: false,
};

function readClock(video: HTMLVideoElement): VideoClock {
  const buffered = video.buffered;
  let bufferedEndMs = 0;
  if (buffered.length > 0) {
    // The range covering the playhead is the one the scrubber should show.
    for (let index = 0; index < buffered.length; index += 1) {
      if (video.currentTime >= buffered.start(index) && video.currentTime <= buffered.end(index)) {
        bufferedEndMs = buffered.end(index) * 1000;
        break;
      }
    }
    if (bufferedEndMs === 0) bufferedEndMs = buffered.end(buffered.length - 1) * 1000;
  }

  return {
    currentTimeMs: video.currentTime * 1000,
    durationMs: Number.isFinite(video.duration) ? video.duration * 1000 : 0,
    bufferedEndMs,
    isPlaying: !video.paused && !video.ended,
    isSeeking: video.seeking,
  };
}

function isMeaningfullyDifferent(a: VideoClock, b: VideoClock): boolean {
  return (
    Math.abs(a.currentTimeMs - b.currentTimeMs) >= 1 ||
    Math.abs(a.durationMs - b.durationMs) >= 1 ||
    Math.abs(a.bufferedEndMs - b.bufferedEndMs) >= 100 ||
    a.isPlaying !== b.isPlaying ||
    a.isSeeking !== b.isSeeking
  );
}

export function useVideoClock(videoRef: React.RefObject<HTMLVideoElement | null>): VideoClock {
  const [clock, setClock] = useState<VideoClock>(INITIAL);
  const latest = useRef<VideoClock>(INITIAL);

  const commit = useCallback((next: VideoClock) => {
    if (!isMeaningfullyDifferent(latest.current, next)) return;
    latest.current = next;
    setClock(next);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let rafHandle = 0;
    let frameHandle = 0;
    let timer: ReturnType<typeof setInterval> | null = null;
    let lastSample = 0;
    let disposed = false;

    const sample = () => commit(readClock(video));

    // Frame callbacks only fire while the video is actually presenting frames,
    // so a timer covers pause, seek and buffering.
    const useFrameCallback = typeof video.requestVideoFrameCallback === "function";

    const onFrame = () => {
      if (disposed) return;
      const now = performance.now();
      if (now - lastSample >= SAMPLE_INTERVAL_MS) {
        lastSample = now;
        sample();
      }
      frameHandle = video.requestVideoFrameCallback(onFrame);
    };

    const onRaf = () => {
      if (disposed) return;
      const now = performance.now();
      if (now - lastSample >= SAMPLE_INTERVAL_MS) {
        lastSample = now;
        sample();
      }
      rafHandle = requestAnimationFrame(onRaf);
    };

    if (useFrameCallback) {
      frameHandle = video.requestVideoFrameCallback(onFrame);
      timer = setInterval(sample, 250);
    } else {
      rafHandle = requestAnimationFrame(onRaf);
    }

    // These are the transitions the UI must never miss.
    const events = [
      "loadedmetadata",
      "durationchange",
      "play",
      "pause",
      "ended",
      "seeking",
      "seeked",
      "progress",
      "ratechange",
      "timeupdate",
    ];
    for (const event of events) video.addEventListener(event, sample);

    sample();

    return () => {
      disposed = true;
      if (rafHandle) cancelAnimationFrame(rafHandle);
      if (frameHandle && useFrameCallback) video.cancelVideoFrameCallback(frameHandle);
      if (timer) clearInterval(timer);
      for (const event of events) video.removeEventListener(event, sample);
    };
  }, [videoRef, commit]);

  return clock;
}
