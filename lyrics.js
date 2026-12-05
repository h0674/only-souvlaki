import { getLyricsSrc } from "./tracks.js";

const SESSION_PREFIX = "only-souvlaki.lrc.v1.";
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

export function parseLRC(rawLrc) {
  if (!rawLrc) return [];
  const lines = rawLrc.replace(/^\uFEFF/, "").split(/\r?\n/);
  const events = [];

  for (const line of lines) {
    const matches = Array.from(line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g));
    if (matches.length === 0) continue;

    const text = line.replace(/\[[^\]]*\]/g, "").trim();
    for (const m of matches) {
      const mins = Number(m[1]);
      const secs = Number(m[2]);
      const frac = m[3] ? Number(m[3].padEnd(3, "0")) / 1000 : 0;
      const start = mins * 60 + secs + frac;
      if (Number.isFinite(start)) {
        events.push({ start, text });
      }
    }
  }

  events.sort((a, b) => a.start - b.start);

  const cues = [];
  for (let i = 0; i < events.length; i++) {
    const curr = events[i];
    if (!curr.text) continue;

    // Next timestamp (including an empty timestamped break line) caps this cue cleanly
    let nextTime = i + 1 < events.length ? events[i + 1].start : curr.start + 6;
    if (nextTime <= curr.start) nextTime = curr.start + 4;
    const end = Math.min(curr.start + 14, Math.max(curr.start + 0.25, nextTime));

    cues.push({
      index: cues.length,
      start: curr.start,
      end,
      text: curr.text,
    });
  }

  return cues;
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

async function fetchFromLrclib(track) {
  const name = track.lrcName;
  const dur = track.lrcDuration || 220;

  // 1. Exact album & duration lookup on LRCLIB
  try {
    const url =
      `https://lrclib.net/api/get?artist_name=Slowdive` +
      `&track_name=${encodeURIComponent(name)}` +
      `&album_name=Souvlaki` +
      `&duration=${encodeURIComponent(String(dur))}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (data && data.syncedLyrics) {
        const cues = parseLRC(data.syncedLyrics);
        if (cues.length > 0) return cues;
      }
    }
  } catch {
    // Fall through to search endpoint.
  }

  // 2. Search fallback picking the synced match closest in duration
  try {
    const url =
      `https://lrclib.net/api/search?artist_name=Slowdive` +
      `&track_name=${encodeURIComponent(name)}`;
    const res = await fetch(url);
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list)) {
        const synced = list
          .filter((item) => item && item.syncedLyrics)
          .sort((a, b) => Math.abs((a.duration || dur) - dur) - Math.abs((b.duration || dur) - dur));
        for (const match of synced) {
          const cues = parseLRC(match.syncedLyrics);
          if (cues.length > 0) return cues;
        }
      }
    }
  } catch {
    // Offline or blocked; caller will fall back to local SRT.
  }

  return null;
}

export async function loadLyricsForTrack(track) {
  if (!track) return { status: "instrumental", source: null, cues: [] };
  if (lyricsCache.has(track.id)) return lyricsCache.get(track.id);

  if (!track.lrcName && !track.srt) {
    const result = { status: "instrumental", source: null, cues: [] };
    lyricsCache.set(track.id, result);
    return result;
  }

  // Check sessionStorage cache for already-fetched LRCLIB cues
  try {
    const cachedRaw = sessionStorage.getItem(SESSION_PREFIX + track.id);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw);
      if (parsed && Array.isArray(parsed.cues) && parsed.cues.length > 0) {
        lyricsCache.set(track.id, parsed);
        return parsed;
      }
    }
  } catch {
    // Ignore sessionStorage read errors.
  }

  // 1. Live online fetch from LRCLIB
  if (track.lrcName) {
    const onlineCues = await fetchFromLrclib(track);
    if (onlineCues && onlineCues.length > 0) {
      const result = { status: "ready", source: "lrclib", cues: onlineCues };
      lyricsCache.set(track.id, result);
      try {
        sessionStorage.setItem(SESSION_PREFIX + track.id, JSON.stringify(result));
      } catch {
        // Ignore sessionStorage quota errors.
      }
      return result;
    }
  }

  // 2. Offline local SRT fallback
  const src = getLyricsSrc(track);
  if (src) {
    try {
      const res = await fetch(src);
      if (res.ok) {
        const text = await res.text();
        const cues = parseSRT(text);
        if (cues.length > 0) {
          const result = { status: "ready", source: "local", cues };
          lyricsCache.set(track.id, result);
          return result;
        }
      }
    } catch {
      // Fall through to missing state.
    }
  }

  const missing = { status: "missing", source: null, cues: [] };
  lyricsCache.set(track.id, missing);
  return missing;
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
