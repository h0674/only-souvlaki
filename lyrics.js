import { getLyricsSrc } from "./tracks.js";

const lyricsCache = new Map();

function parseSrtTimestamp(raw) {
  const match = raw.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) return NaN;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  const secs = Number(match[3]);
  const ms = Number(match[4].padEnd(3, "0"));
  return hours * 3600 + mins * 60 + secs + ms / 1000;
}

export function parseSRT(rawText) {
  if (!rawText) return [];
  const cleaned = rawText.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return [];

  const blocks = cleaned.split(/\r?\n\r?\n+/);
  const cues = [];

  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const timeLineIdx = lines.findIndex((line) => line.includes("-->"));
    if (timeLineIdx < 0) continue;

    const parts = lines[timeLineIdx].split("-->");
    if (parts.length < 2) continue;

    const start = parseSrtTimestamp(parts[0]);
    const end = parseSrtTimestamp(parts[1].trim().split(/\s+/)[0]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;

    const text = lines
      .slice(timeLineIdx + 1)
      .map((l) => l.trim())
      .filter(Boolean)
      .join(" ");
    if (!text) continue;

    cues.push({
      index: cues.length,
      start,
      end: Math.max(start + 0.05, end),
      text,
    });
  }

  cues.sort((a, b) => a.start - b.start);
  cues.forEach((cue, i) => {
    cue.index = i;
  });
  return cues;
}

export async function loadLyricsForTrack(track) {
  if (!track) return { status: "instrumental", cues: [] };
  if (lyricsCache.has(track.id)) return lyricsCache.get(track.id);

  const src = getLyricsSrc(track);
  if (!src) {
    const result = { status: "instrumental", cues: [] };
    lyricsCache.set(track.id, result);
    return result;
  }

  try {
    const res = await fetch(src);
    if (!res.ok) {
      const missing = { status: "missing", cues: [] };
      lyricsCache.set(track.id, missing);
      return missing;
    }
    const text = await res.text();
    const cues = parseSRT(text);
    const result = cues.length > 0 ? { status: "ready", cues } : { status: "missing", cues: [] };
    lyricsCache.set(track.id, result);
    return result;
  } catch {
    const missing = { status: "missing", cues: [] };
    lyricsCache.set(track.id, missing);
    return missing;
  }
}

export function getSyncState(cues, currentTime) {
  if (!Array.isArray(cues) || cues.length === 0) {
    return {
      activeIndex: -1,
      nextIndex: -1,
      isPrelude: false,
      isInterlude: false,
      lineProgress: 0,
    };
  }

  const t = Number.isFinite(currentTime) ? currentTime : 0;
  const firstStart = cues[0].start;

  if (t < firstStart) {
    return {
      activeIndex: -1,
      nextIndex: 0,
      isPrelude: true,
      isInterlude: false,
      lineProgress: 0,
    };
  }

  // Prefer the exact active cue where start <= t < end
  let activeIndex = -1;
  for (let i = 0; i < cues.length; i++) {
    if (t >= cues[i].start && t < cues[i].end) {
      activeIndex = i;
      break;
    }
  }

  if (activeIndex >= 0) {
    const cue = cues[activeIndex];
    const span = Math.max(0.1, cue.end - cue.start);
    return {
      activeIndex,
      nextIndex: activeIndex + 1 < cues.length ? activeIndex + 1 : -1,
      isPrelude: false,
      isInterlude: false,
      lineProgress: Math.min(1, Math.max(0, (t - cue.start) / span)),
    };
  }

  // Between cues (interlude) or past the final cue
  let nextIndex = -1;
  for (let i = 0; i < cues.length; i++) {
    if (cues[i].start > t) {
      nextIndex = i;
      break;
    }
  }

  return {
    activeIndex: -1,
    nextIndex,
    isPrelude: false,
    isInterlude: nextIndex >= 0,
    lineProgress: 0,
  };
}
