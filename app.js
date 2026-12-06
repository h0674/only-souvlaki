import { ALBUM_META, TRACKS, getAudioSrc } from "./tracks.js";
import { createVisualEngine } from "./visuals.js";
import { createBackdropEngine } from "./backdrop.js";
import { loadLyricsForTrack, getSyncState } from "./lyrics.js";

const STORAGE_KEY = "only-souvlaki.player.v4";
const PLAY_RING_CIRCUMFERENCE = 2 * Math.PI * 27;

const audio = document.getElementById("audio-player");
const coverImage = document.getElementById("cover-image");
const coverFrame = document.getElementById("cover-frame");
const hazeCanvas = document.getElementById("haze-canvas");
const driftCanvas = document.getElementById("drift-canvas");
const horizonCanvas = document.getElementById("horizon-canvas");

const nowMetaEl = document.getElementById("now-meta");
const nowStampEl = document.getElementById("now-stamp");
const nowBadgeEl = document.getElementById("now-badge");
const nowTitleEl = document.getElementById("now-title");
const nowNoteEl = document.getElementById("now-note");
const audioStatusEl = document.getElementById("audio-status");

const scrubberWrap = document.getElementById("scrubber-wrap");
const seekSlider = document.getElementById("seek-slider");
const seekTooltip = document.getElementById("seek-tooltip");
const timeElapsedEl = document.getElementById("time-elapsed");
const timeDurationEl = document.getElementById("time-duration");

const playBtn = document.getElementById("play-btn");
const playProgressRing = document.getElementById("play-progress-ring");
const playRipple = document.getElementById("play-ripple");
const prevBtn = document.getElementById("prev-btn");
const nextBtn = document.getElementById("next-btn");
const shuffleBtn = document.getElementById("shuffle-btn");
const repeatBtn = document.getElementById("repeat-btn");

const muteBtn = document.getElementById("mute-btn");
const volumeSlider = document.getElementById("volume-slider");
const volumeFill = document.getElementById("volume-fill");
const volumeThumb = document.getElementById("volume-thumb");
const volumeReadout = document.getElementById("volume-readout");

const viewTracksBtn = document.getElementById("view-tracks-btn");
const viewLyricsBtn = document.getElementById("view-lyrics-btn");
const stageMetaHintEl = document.getElementById("stage-meta-hint");
const atmosphereLabelEl = document.getElementById("atmosphere-label");
const tracksPanel = document.getElementById("tracks-panel");
const lyricsPanel = document.getElementById("lyrics-panel");
const tracklistRoot = document.getElementById("tracklist-root");
const lyricsRoot = document.getElementById("lyrics-root");
const creditsList = document.getElementById("credits-list");
const discTabButtons = Array.from(document.querySelectorAll(".disc-tab"));

const fullscreenBtn = document.getElementById("fullscreen-btn");
const fullscreenStage = document.getElementById("fullscreen-stage");
const fsCanvas = document.getElementById("fs-canvas");
const fsExitBtn = document.getElementById("fs-exit-btn");
const fsLyricsBtn = document.getElementById("fs-lyrics-btn");
const fsLyricsStage = document.getElementById("fs-lyrics-stage");
const fsLyricCurrentEl = document.getElementById("fs-lyric-current");
const fsLyricNextEl = document.getElementById("fs-lyric-next");
const fsModeButtons = Array.from(document.querySelectorAll(".fs-mode-btn"));
const fsStampEl = document.getElementById("fs-stamp");
const fsTitleEl = document.getElementById("fs-title");
const fsNoteEl = document.getElementById("fs-note");
const fsPlayBtn = document.getElementById("fs-play-btn");
const fsPrevBtn = document.getElementById("fs-prev-btn");
const fsNextBtn = document.getElementById("fs-next-btn");
const fsElapsedEl = document.getElementById("fs-elapsed");
const fsDurationEl = document.getElementById("fs-duration");
const fsTrackFill = document.getElementById("fs-track-fill");
const fsSeekSlider = document.getElementById("fs-seek-slider");

const shortcutsBtn = document.getElementById("shortcuts-btn");
const shortcutsDialog = document.getElementById("shortcuts-dialog");
const shortcutsClose = document.getElementById("shortcuts-close");

const transportAnchor = document.getElementById("transport-anchor");
const miniPlayer = document.getElementById("mini-player");
const miniTitleEl = document.getElementById("mini-title");
const miniTimeEl = document.getElementById("mini-time");
const miniPlayBtn = document.getElementById("mini-play-btn");
const miniNextBtn = document.getElementById("mini-next-btn");

const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const state = {
  trackIndex: 0,
  filter: "all",
  rightView: "tracks",
  shuffle: false,
  repeat: "off",
  volume: 0.85,
  muted: false,
  fullscreen: false,
  fsLyrics: true,
  visualMode: "drift",
  isSeeking: false,
  hoverRatio: null,
  shuffleHistory: [],
  measuredDurations: new Map(),
  lyricsStatus: "loading",
  lyricsSource: null,
  lyricsCues: [],
  lastActiveLyricIndex: -99,
  lastPreludeState: null,
  manualScrollUntil: 0,
};

let audioCtx = null;
let analyser = null;
let freqData = null;
let audioGraphReady = false;
let audioGraphFailed = false;
let fsIdleTimer = 0;
let volPopTimer = 0;
let visualEngine = null;
let backdropEngine = null;
let waveformController = null;
let lyricLoadToken = 0;

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const rounded = Math.floor(seconds);
  const mins = Math.floor(rounded / 60);
  const secs = String(rounded % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function buildWaveformSilhouette(trackId) {
  let seed = 2166136261;
  for (let i = 0; i < trackId.length; i++) {
    seed ^= trackId.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const bars = [];
  for (let i = 0; i < 64; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const norm = (seed >>> 0) / 4294967295;
    const envelope = Math.sin((i / 63) * Math.PI) * 0.42 + 0.58;
    bars.push(0.2 + norm * 0.72 * envelope);
  }
  return bars;
}

const waveformCache = new Map(TRACKS.map((t) => [t.id, buildWaveformSilhouette(t.id)]));

function loadPersistedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.trackId) {
      const idx = TRACKS.findIndex((t) => t.id === saved.trackId);
      if (idx >= 0) state.trackIndex = idx;
    }
    if (["all", "1", "2"].includes(saved.filter)) state.filter = saved.filter;
    if (["tracks", "lyrics"].includes(saved.rightView)) state.rightView = saved.rightView;
    if (typeof saved.shuffle === "boolean") state.shuffle = saved.shuffle;
    if (["off", "all", "one"].includes(saved.repeat)) state.repeat = saved.repeat;
    if (typeof saved.volume === "number" && saved.volume >= 0 && saved.volume <= 1) {
      state.volume = saved.volume;
    }
    if (typeof saved.muted === "boolean") state.muted = saved.muted;
    if (typeof saved.fsLyrics === "boolean") state.fsLyrics = saved.fsLyrics;
    if (["drift", "prism", "strip"].includes(saved.visualMode)) {
      state.visualMode = saved.visualMode;
    }
  } catch {
    // Ignore storage read errors.
  }
}

function savePersistedState() {
  try {
    const current = TRACKS[state.trackIndex];
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        trackId: current ? current.id : "alison",
        filter: state.filter,
        rightView: state.rightView,
        shuffle: state.shuffle,
        repeat: state.repeat,
        volume: state.volume,
        muted: state.muted,
        fsLyrics: state.fsLyrics,
        visualMode: state.visualMode,
      })
    );
  } catch {
    // Ignore storage write errors.
  }
}

function ensureAudioGraph() {
  if (audioGraphReady || audioGraphFailed) return;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      audioGraphFailed = true;
      return;
    }
    audioCtx = new AudioContextClass();
    const source = audioCtx.createMediaElementSource(audio);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.82;
    source.connect(analyser);
    analyser.connect(audioCtx.destination);
    freqData = new Uint8Array(analyser.frequencyBinCount);
    audioGraphReady = true;
  } catch {
    audioGraphFailed = true;
  }
}

function getAudioMetrics() {
  const playing = !audio.paused && !audio.ended;
  const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  const progress = state.isSeeking
    ? Math.min(1, Math.max(0, Number(seekSlider.value) / 1000))
    : dur > 0
    ? Math.min(1, Math.max(0, audio.currentTime / dur))
    : 0;

  if (!analyser || !freqData || !playing) {
    return { bass: 0, mid: 0, energy: 0, playing, progress, currentTime: audio.currentTime || 0, duration: dur, bins: null };
  }
  analyser.getByteFrequencyData(freqData);
  let bass = 0;
  let mid = 0;
  for (let i = 0; i < 6; i++) bass += freqData[i];
  for (let i = 6; i < 24; i++) mid += freqData[i];
  bass /= 6 * 255;
  mid /= 18 * 255;
  return {
    bass,
    mid,
    energy: bass * 0.58 + mid * 0.42,
    playing,
    progress,
    currentTime: audio.currentTime || 0,
    duration: dur,
    bins: freqData,
  };
}

function setStatusError(message) {
  if (!message) {
    audioStatusEl.hidden = true;
    audioStatusEl.textContent = "";
    return;
  }
  audioStatusEl.hidden = false;
  audioStatusEl.textContent = message;
}

function getVisibleTrackIndices() {
  if (state.filter === "1") {
    return TRACKS.map((t, i) => (t.disc === 1 ? i : -1)).filter((i) => i >= 0);
  }
  if (state.filter === "2") {
    return TRACKS.map((t, i) => (t.disc === 2 ? i : -1)).filter((i) => i >= 0);
  }
  return TRACKS.map((_, i) => i);
}

function updateProgressIndicators(ratio) {
  const clamped = Math.min(1, Math.max(0, ratio || 0));
  const pct = (clamped * 100).toFixed(2) + "%";
  seekSlider.value = String(Math.round(clamped * 1000));
  fsSeekSlider.value = String(Math.round(clamped * 1000));
  fsTrackFill.style.width = pct;

  if (playProgressRing) {
    playProgressRing.style.strokeDashoffset = String(PLAY_RING_CIRCUMFERENCE * (1 - clamped));
  }
}

function updateTrackDurationReadout(track) {
  const measured = state.measuredDurations.get(track.id);
  const label = Number.isFinite(measured) ? formatTime(measured) : track.duration;
  timeDurationEl.textContent = label;
  fsDurationEl.textContent = label;
  miniTimeEl.textContent = `${formatTime(audio.currentTime)} / ${label}`;
}

function syncDocumentTitle(track, isPlaying) {
  const prefix = isPlaying ? "▶ " : "";
  document.title = `${prefix}${track.title} — slowdive • souvlaki`;
}

function updateMediaSession(track) {
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: ALBUM_META.artist,
      album: `${ALBUM_META.title} (${ALBUM_META.catalog})`,
      artwork: [{ src: ALBUM_META.cover, sizes: "300x300", type: "image/jpeg" }],
    });
  } catch {
    // Ignore unsupported MediaMetadata.
  }
}

function triggerSwitchAnimation() {
  if (prefersReducedMotion) return;
  nowMetaEl.classList.remove("is-switching");
  coverFrame.classList.remove("is-switching");
  void nowMetaEl.offsetWidth;
  nowMetaEl.classList.add("is-switching");
  coverFrame.classList.add("is-switching");
}

function triggerPlayRipple() {
  if (prefersReducedMotion || !playRipple) return;
  playRipple.classList.remove("is-pulsing");
  void playRipple.offsetWidth;
  playRipple.classList.add("is-pulsing");
}

function updateAtmosphereLabel() {
  if (!atmosphereLabelEl || !backdropEngine) return;
  const scene = backdropEngine.getScene();
  atmosphereLabelEl.textContent = scene === "stars" ? "Stargazing" : "Snowfall";
}

function updateStageMetaHint() {
  if (state.rightView === "tracks") {
    const visible = getVisibleTrackIndices();
    const syncedCount = visible.filter((i) => Boolean(TRACKS[i].lrcName)).length;
    stageMetaHintEl.textContent = `${visible.length} tracks · ${syncedCount} synced`;
  } else if (state.lyricsStatus === "ready") {
    const srcTag = state.lyricsSource === "lrclib" ? "LRCLIB" : "local";
    stageMetaHintEl.textContent = `${state.lyricsCues.length} lines (${srcTag}) · click line to seek`;
  } else if (state.lyricsStatus === "instrumental") {
    stageMetaHintEl.textContent = "Instrumental / archival session";
  } else if (state.lyricsStatus === "missing") {
    stageMetaHintEl.textContent = "Lyrics unavailable";
  } else {
    stageMetaHintEl.textContent = "Fetching synced lyrics…";
  }
}

function renderLyricsDOM() {
  lyricsRoot.innerHTML = "";
  state.lastActiveLyricIndex = -99;
  state.lastPreludeState = null;

  if (state.lyricsStatus === "instrumental") {
    lyricsRoot.innerHTML = `
      <div class="lyrics-empty">
        <p class="lyrics-empty-title">Instrumental / Archival Session</p>
        <p class="lyrics-empty-sub">No synced lyrics are included for this track.</p>
      </div>
    `;
    updateStageMetaHint();
    return;
  }

  if (state.lyricsStatus === "missing") {
    lyricsRoot.innerHTML = `
      <div class="lyrics-empty">
        <p class="lyrics-empty-title">Synced Lyrics Unavailable</p>
        <p class="lyrics-empty-sub">Could not load lyrics online or from local assets.</p>
      </div>
    `;
    updateStageMetaHint();
    return;
  }

  if (state.lyricsStatus === "loading") {
    lyricsRoot.innerHTML = `
      <div class="lyrics-empty">
        <p class="lyrics-empty-sub">Loading synced lyrics…</p>
      </div>
    `;
    updateStageMetaHint();
    return;
  }

  const frag = document.createDocumentFragment();
  const prelude = document.createElement("div");
  prelude.className = "lyrics-prelude";
  prelude.setAttribute("aria-hidden", "true");
  prelude.innerHTML = "<span></span><span></span><span></span>";
  frag.appendChild(prelude);

  for (const cue of state.lyricsCues) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lyric-line";
    btn.dataset.cueIndex = String(cue.index);

    const textSpan = document.createElement("span");
    textSpan.className = "lyric-text";
    textSpan.textContent = cue.text;

    const tsSpan = document.createElement("span");
    tsSpan.className = "lyric-ts";
    tsSpan.textContent = formatTime(cue.start);

    btn.append(textSpan, tsSpan);
    btn.addEventListener("click", () => {
      audio.currentTime = cue.start;
      state.manualScrollUntil = 0;
      syncLyricsToTime(cue.start, { forceScroll: true });
      if (audio.paused) playCurrent({ autoOpenLyrics: false });
    });

    frag.appendChild(btn);
  }

  lyricsRoot.appendChild(frag);
  updateStageMetaHint();
  syncLyricsToTime(audio.currentTime, { forceScroll: true });
}

function updateFullscreenLyrics(sync) {
  const show = state.fullscreen && state.fsLyrics && state.lyricsStatus === "ready";
  fsLyricsStage.hidden = !show;
  if (!show) return;

  const { activeIndex, nextIndex, isPrelude, isInterlude } = sync;
  if (activeIndex >= 0 && state.lyricsCues[activeIndex]) {
    const currentText = state.lyricsCues[activeIndex].text;
    const nextText = nextIndex >= 0 && state.lyricsCues[nextIndex] ? state.lyricsCues[nextIndex].text : "";
    if (fsLyricCurrentEl.textContent !== currentText) {
      fsLyricCurrentEl.textContent = currentText;
      if (!prefersReducedMotion) {
        fsLyricCurrentEl.classList.remove("is-entering");
        void fsLyricCurrentEl.offsetWidth;
        fsLyricCurrentEl.classList.add("is-entering");
      }
    }
    fsLyricNextEl.textContent = nextText;
  } else if (isPrelude || isInterlude) {
    fsLyricCurrentEl.textContent = "· · ·";
    fsLyricNextEl.textContent = nextIndex >= 0 && state.lyricsCues[nextIndex] ? state.lyricsCues[nextIndex].text : "";
  } else {
    fsLyricCurrentEl.textContent = "";
    fsLyricNextEl.textContent = "";
  }
}

function syncLyricsToTime(timeSec, { forceScroll = false } = {}) {
  if (state.lyricsStatus !== "ready" || state.lyricsCues.length === 0) {
    updateFullscreenLyrics({ activeIndex: -1, nextIndex: -1, isPrelude: false, isInterlude: false });
    return;
  }

  const sync = getSyncState(state.lyricsCues, timeSec);
  updateFullscreenLyrics(sync);

  const preludeOrInterlude = sync.isPrelude || sync.isInterlude;
  if (sync.activeIndex === state.lastActiveLyricIndex && preludeOrInterlude === state.lastPreludeState) {
    return;
  }

  state.lastActiveLyricIndex = sync.activeIndex;
  state.lastPreludeState = preludeOrInterlude;

  const preludeEl = lyricsRoot.querySelector(".lyrics-prelude");
  if (preludeEl) {
    preludeEl.classList.toggle("is-active", preludeOrInterlude);
  }

  const rows = lyricsRoot.querySelectorAll(".lyric-line");
  let activeRow = null;
  rows.forEach((row, i) => {
    const isActive = i === sync.activeIndex;
    const isPast = sync.activeIndex >= 0 ? i < sync.activeIndex : sync.nextIndex >= 0 ? i < sync.nextIndex : true;
    row.classList.toggle("is-active", isActive);
    row.classList.toggle("is-past", !isActive && isPast);
    row.setAttribute("aria-current", isActive ? "true" : "false");
    if (isActive) activeRow = row;
  });

  if (state.rightView === "lyrics" && activeRow && (forceScroll || performance.now() > state.manualScrollUntil)) {
    activeRow.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "center",
    });
  }
}

async function fetchLyricsForCurrentTrack() {
  const track = TRACKS[state.trackIndex];
  const token = ++lyricLoadToken;
  state.lyricsStatus = "loading";
  state.lyricsSource = null;
  state.lyricsCues = [];
  renderLyricsDOM();

  const res = await loadLyricsForTrack(track);
  if (token !== lyricLoadToken) return;
  state.lyricsStatus = res.status;
  state.lyricsSource = res.source;
  state.lyricsCues = res.cues;
  renderLyricsDOM();
}

function renderNowPlaying({ animate = false } = {}) {
  const track = TRACKS[state.trackIndex];
  const discTotal = track.disc === 1 ? 10 : 9;
  const discLabel = track.disc === 1 ? "DISC I" : "DISC II";
  const stamp = `${discLabel} · ${String(track.trackNumber).padStart(2, "0")} / ${String(discTotal).padStart(2, "0")}`;

  nowStampEl.textContent = stamp;
  nowTitleEl.textContent = track.title;
  nowNoteEl.textContent = track.note;
  miniTitleEl.textContent = track.title;

  fsStampEl.textContent = stamp;
  fsTitleEl.textContent = track.title;
  fsNoteEl.textContent = track.note;

  if (track.badge) {
    nowBadgeEl.hidden = false;
    nowBadgeEl.textContent = track.badge;
  } else {
    nowBadgeEl.hidden = true;
    nowBadgeEl.textContent = "";
  }

  if (animate) triggerSwitchAnimation();

  updateTrackDurationReadout(track);
  syncDocumentTitle(track, !audio.paused);
  updateMediaSession(track);
  highlightCurrentTrackRow();
}

function highlightCurrentTrackRow() {
  const currentId = TRACKS[state.trackIndex].id;
  const rows = tracklistRoot.querySelectorAll(".track-row");
  rows.forEach((row) => {
    const isMatch = row.dataset.trackId === currentId;
    row.classList.toggle("is-current", isMatch);
    const btn = row.querySelector(".track-btn");
    if (btn) btn.setAttribute("aria-current", isMatch ? "true" : "false");
  });
}

function renderTracklist() {
  const groups = [];
  if (state.filter === "all" || state.filter === "1") {
    groups.push({
      disc: 1,
      heading: "Disc I — Souvlaki",
      meta: "Original LP · 1993 · 10 tracks",
      tracks: TRACKS.map((track, idx) => ({ track, idx })).filter((x) => x.track.disc === 1),
    });
  }
  if (state.filter === "all" || state.filter === "2") {
    groups.push({
      disc: 2,
      heading: "Disc II — Singles, 5 EP & Remixes",
      meta: "Archival Sessions · 9 tracks",
      tracks: TRACKS.map((track, idx) => ({ track, idx })).filter((x) => x.track.disc === 2),
    });
  }

  tracklistRoot.innerHTML = "";
  const frag = document.createDocumentFragment();
  let rowIndex = 0;

  for (const group of groups) {
    const section = document.createElement("section");
    section.className = "disc-group";

    const heading = document.createElement("h2");
    heading.className = "disc-heading";
    const titleSpan = document.createElement("span");
    titleSpan.textContent = group.heading;
    const metaSpan = document.createElement("span");
    metaSpan.className = "disc-heading-meta";
    metaSpan.textContent = group.meta;
    heading.append(titleSpan, metaSpan);

    const ol = document.createElement("ol");
    ol.className = "track-rows";

    for (const { track, idx } of group.tracks) {
      const li = document.createElement("li");
      li.className = "track-row";
      li.dataset.trackId = track.id;
      li.style.setProperty("--i", String(rowIndex++));

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "track-btn";
      btn.addEventListener("click", () => {
        if (idx === state.trackIndex) {
          togglePlayPause();
        } else {
          selectTrack(idx, { autoplay: true, animate: true, cycleBackdrop: true });
        }
      });

      const numWrap = document.createElement("span");
      numWrap.className = "track-num-wrap";
      const num = document.createElement("span");
      num.className = "track-num";
      num.textContent = String(track.trackNumber).padStart(2, "0");

      const eq = document.createElement("span");
      eq.className = "eq-bars";
      eq.setAttribute("aria-hidden", "true");
      eq.innerHTML = "<span></span><span></span><span></span><span></span>";
      numWrap.append(num, eq);

      const main = document.createElement("span");
      main.className = "track-main";
      const title = document.createElement("span");
      title.className = "track-title";
      title.textContent = track.title;
      main.appendChild(title);

      if (track.badge) {
        const badge = document.createElement("span");
        badge.className = "track-badge";
        badge.textContent = track.badge;
        main.appendChild(badge);
      }

      const rightMeta = document.createElement("span");
      rightMeta.className = "track-right-meta";
      if (track.lrcName) {
        const syncDot = document.createElement("span");
        syncDot.className = "track-sync-dot";
        syncDot.title = "Time-synced lyrics available";
        syncDot.setAttribute("aria-label", "Time-synced lyrics available");
        rightMeta.appendChild(syncDot);
      }

      const dur = document.createElement("span");
      dur.className = "track-duration";
      dur.dataset.durationFor = track.id;
      const measured = state.measuredDurations.get(track.id);
      dur.textContent = Number.isFinite(measured) ? formatTime(measured) : track.duration;
      rightMeta.appendChild(dur);

      btn.append(numWrap, main, rightMeta);
      li.appendChild(btn);
      ol.appendChild(li);
    }

    section.append(heading, ol);
    frag.appendChild(section);
  }

  tracklistRoot.appendChild(frag);
  highlightCurrentTrackRow();
  updateStageMetaHint();
}

function renderCredits() {
  creditsList.innerHTML = "";
  for (const credit of ALBUM_META.credits) {
    const li = document.createElement("li");
    li.textContent = credit;
    creditsList.appendChild(li);
  }
}

function triggerMuteBounce() {
  if (prefersReducedMotion || !muteBtn) return;
  muteBtn.classList.remove("is-bouncing");
  void muteBtn.offsetWidth;
  muteBtn.classList.add("is-bouncing");
}

function triggerVolumeReadoutPop() {
  if (prefersReducedMotion || !volumeReadout) return;
  volumeReadout.classList.add("is-popping");
  clearTimeout(volPopTimer);
  volPopTimer = setTimeout(() => volumeReadout.classList.remove("is-popping"), 220);
}

function updateVolumeUI({ pop = false } = {}) {
  const effectiveVol = state.muted ? 0 : state.volume;
  const pct = Math.round(effectiveVol * 100);
  audio.volume = state.volume;
  audio.muted = state.muted;
  volumeSlider.value = String(state.volume);
  volumeFill.style.width = `${pct}%`;
  if (volumeThumb) volumeThumb.style.left = `${pct}%`;
  volumeReadout.textContent = state.muted ? "MUTE" : `${pct}%`;
  muteBtn.setAttribute("aria-pressed", state.muted ? "true" : "false");
  muteBtn.setAttribute("aria-label", state.muted ? "Unmute" : "Mute");

  const level = state.muted || state.volume === 0 ? "muted" : state.volume < 0.5 ? "low" : "high";
  muteBtn.dataset.volLevel = level;
  if (pop) triggerVolumeReadoutPop();
}

function updateRightViewUI({ pop = false } = {}) {
  const isLyrics = state.rightView === "lyrics";
  tracksPanel.hidden = isLyrics;
  lyricsPanel.hidden = !isLyrics;
  viewTracksBtn.classList.toggle("is-active", !isLyrics);
  viewLyricsBtn.classList.toggle("is-active", isLyrics);
  viewTracksBtn.setAttribute("aria-selected", !isLyrics ? "true" : "false");
  viewLyricsBtn.setAttribute("aria-selected", isLyrics ? "true" : "false");
  updateStageMetaHint();

  if (isLyrics) {
    if (pop && !prefersReducedMotion) {
      lyricsPanel.classList.remove("is-popping");
      void lyricsPanel.offsetWidth;
      lyricsPanel.classList.add("is-popping");
    }
    syncLyricsToTime(audio.currentTime, { forceScroll: true });
  }
}

function setRightView(view, { pop = false } = {}) {
  if (!["tracks", "lyrics"].includes(view)) return;
  const changed = state.rightView !== view;
  state.rightView = view;
  updateRightViewUI({ pop: pop && changed });
  savePersistedState();
}

function updateTransportButtons() {
  const playing = !audio.paused && !audio.ended;
  document.body.classList.toggle("is-playing", playing);
  playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
  fsPlayBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
  miniPlayBtn.setAttribute("aria-label", playing ? "Pause" : "Play");

  shuffleBtn.setAttribute("aria-pressed", state.shuffle ? "true" : "false");
  repeatBtn.dataset.repeat = state.repeat;
  const repeatLabels = {
    off: "Repeat: off",
    all: "Repeat: all tracks",
    one: "Repeat: current track",
  };
  repeatBtn.setAttribute("aria-label", repeatLabels[state.repeat]);

  discTabButtons.forEach((tab) => {
    const active = tab.dataset.filter === state.filter;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
  });

  fsLyricsBtn.setAttribute("aria-pressed", state.fsLyrics ? "true" : "false");

  if ("mediaSession" in navigator) {
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  }

  syncDocumentTitle(TRACKS[state.trackIndex], playing);
  if (!playing && state.fullscreen) {
    fullscreenStage.classList.remove("is-idle");
    clearTimeout(fsIdleTimer);
  }
  if (waveformController) {
    waveformController.drawOnce();
    waveformController.syncLoop();
  }
}

function selectTrack(index, { autoplay = false, animate = false, cycleBackdrop = false } = {}) {
  if (index < 0 || index >= TRACKS.length) return;
  const trackChanged = index !== state.trackIndex;
  state.trackIndex = index;
  const track = TRACKS[index];

  if (cycleBackdrop && trackChanged && backdropEngine) {
    backdropEngine.toggleScene();
    updateAtmosphereLabel();
  }

  setStatusError("");
  audio.src = getAudioSrc(track);
  audio.currentTime = 0;
  timeElapsedEl.textContent = "0:00";
  fsElapsedEl.textContent = "0:00";
  updateProgressIndicators(0);

  renderNowPlaying({ animate });
  fetchLyricsForCurrentTrack();
  savePersistedState();
  if (waveformController) waveformController.drawOnce();

  if (autoplay) {
    playCurrent({ autoOpenLyrics: Boolean(track.lrcName) });
  } else {
    updateTransportButtons();
  }
}

async function playCurrent({ autoOpenLyrics = true } = {}) {
  ensureAudioGraph();
  if (audioCtx && audioCtx.state === "suspended") {
    try {
      await audioCtx.resume();
    } catch {
      // Proceed if AudioContext resume is restricted.
    }
  }

  try {
    setStatusError("");
    await audio.play();
    updateTransportButtons();

    const track = TRACKS[state.trackIndex];
    if (autoOpenLyrics && track && track.lrcName && state.rightView !== "lyrics") {
      setRightView("lyrics", { pop: true });
    }
    if (state.fullscreen) scheduleFsHudHide();
  } catch (err) {
    if (err && err.name === "NotAllowedError") {
      setStatusError("Playback paused by browser policy — press Play to listen.");
    } else {
      setStatusError(`Unable to play "${TRACKS[state.trackIndex].title}". Verify audio asset availability.`);
    }
    updateTransportButtons();
  }
}

function togglePlayPause() {
  triggerPlayRipple();
  if (audio.paused) {
    playCurrent({ autoOpenLyrics: true });
  } else {
    audio.pause();
    updateTransportButtons();
  }
}

function pickNextIndex({ fromEnd = false } = {}) {
  const pool = getVisibleTrackIndices();
  if (pool.length === 0) return state.trackIndex;

  if (state.shuffle) {
    if (pool.length === 1) return pool[0];
    const candidates = pool.filter((i) => i !== state.trackIndex);
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    state.shuffleHistory.push(state.trackIndex);
    if (state.shuffleHistory.length > 40) state.shuffleHistory.shift();
    return chosen;
  }

  const pos = pool.indexOf(state.trackIndex);
  if (pos === -1) return pool[0];
  if (pos + 1 < pool.length) return pool[pos + 1];
  if (!fromEnd || state.repeat === "all") return pool[0];
  return -1;
}

function playNext({ fromEnd = false } = {}) {
  if (fromEnd && state.repeat === "one") {
    if (backdropEngine) {
      backdropEngine.toggleScene();
      updateAtmosphereLabel();
    }
    audio.currentTime = 0;
    playCurrent({ autoOpenLyrics: true });
    return;
  }
  const nextIdx = pickNextIndex({ fromEnd });
  if (nextIdx < 0) {
    audio.pause();
    audio.currentTime = 0;
    timeElapsedEl.textContent = "0:00";
    fsElapsedEl.textContent = "0:00";
    updateProgressIndicators(0);
    syncLyricsToTime(0);
    updateTransportButtons();
    return;
  }
  selectTrack(nextIdx, { autoplay: true, animate: true, cycleBackdrop: true });
}

function playPrevious() {
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    syncLyricsToTime(0, { forceScroll: true });
    return;
  }

  const pool = getVisibleTrackIndices();
  if (pool.length === 0) return;

  if (state.shuffle && state.shuffleHistory.length > 0) {
    const prevIdx = state.shuffleHistory.pop();
    if (pool.includes(prevIdx)) {
      selectTrack(prevIdx, { autoplay: true, animate: true, cycleBackdrop: true });
      return;
    }
  }

  const pos = pool.indexOf(state.trackIndex);
  if (pos <= 0) {
    selectTrack(pool[pool.length - 1], { autoplay: true, animate: true, cycleBackdrop: true });
  } else {
    selectTrack(pool[pos - 1], { autoplay: true, animate: true, cycleBackdrop: true });
  }
}

function setFilter(nextFilter) {
  if (!["all", "1", "2"].includes(nextFilter)) return;
  state.filter = nextFilter;
  renderTracklist();
  updateTransportButtons();
  savePersistedState();
}

function setVisualMode(nextMode) {
  if (!["drift", "prism", "strip"].includes(nextMode)) return;
  state.visualMode = nextMode;
  if (visualEngine) visualEngine.setMode(nextMode);
  fsModeButtons.forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.visual === nextMode);
  });
  savePersistedState();
}

function cycleVisualMode() {
  const order = ["drift", "prism", "strip"];
  const next = order[(order.indexOf(state.visualMode) + 1) % order.length];
  setVisualMode(next);
}

function toggleFullscreenLyrics() {
  state.fsLyrics = !state.fsLyrics;
  updateTransportButtons();
  syncLyricsToTime(audio.currentTime);
  savePersistedState();
}

function scheduleFsHudHide() {
  clearTimeout(fsIdleTimer);
  fullscreenStage.classList.remove("is-idle");
  if (!audio.paused && state.fullscreen) {
    fsIdleTimer = setTimeout(() => {
      if (state.fullscreen && !audio.paused) {
        fullscreenStage.classList.add("is-idle");
      }
    }, 3200);
  }
}

async function enterFullscreen() {
  if (state.fullscreen) return;
  state.fullscreen = true;
  if (backdropEngine) backdropEngine.pause();
  hazeCanvas.hidden = true;
  if (driftCanvas) driftCanvas.hidden = true;

  fullscreenStage.hidden = false;
  requestAnimationFrame(() => fullscreenStage.classList.add("is-open"));
  fullscreenBtn.setAttribute("aria-expanded", "true");
  setVisualMode(state.visualMode);
  updateTransportButtons();
  syncLyricsToTime(audio.currentTime);
  if (waveformController) waveformController.syncLoop();
  if (visualEngine) visualEngine.start();
  scheduleFsHudHide();

  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    }
  } catch {
    // Overlay works seamlessly if native fullscreen API is blocked.
  }
}

async function exitFullscreen({ fromNativeEvent = false } = {}) {
  if (!state.fullscreen) return;
  state.fullscreen = false;
  clearTimeout(fsIdleTimer);
  fullscreenStage.classList.remove("is-idle");
  fullscreenStage.classList.remove("is-open");
  fullscreenStage.hidden = true;
  fullscreenBtn.setAttribute("aria-expanded", "false");
  fsLyricsStage.hidden = true;
  if (visualEngine) visualEngine.stop();

  hazeCanvas.hidden = false;
  if (driftCanvas) driftCanvas.hidden = false;
  if (backdropEngine && !document.hidden) backdropEngine.resume();
  if (waveformController) {
    waveformController.drawOnce();
    waveformController.syncLoop();
  }

  if (!fromNativeEvent && document.fullscreenElement && document.exitFullscreen) {
    try {
      await document.exitFullscreen();
    } catch {
      // Ignore native exit errors.
    }
  }
}

function toggleFullscreen() {
  if (state.fullscreen) exitFullscreen();
  else enterFullscreen();
}

function setupSleeveTilt() {
  if (prefersReducedMotion || !coverFrame) return;
  coverFrame.addEventListener("pointermove", (e) => {
    const rect = coverFrame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const tiltY = (nx - 0.5) * 9;
    const tiltX = (0.5 - ny) * 9;
    coverFrame.style.setProperty("--tilt-x", `${tiltX.toFixed(2)}deg`);
    coverFrame.style.setProperty("--tilt-y", `${tiltY.toFixed(2)}deg`);
    coverFrame.style.setProperty("--sheen-x", `${(nx * 100).toFixed(1)}%`);
    coverFrame.style.setProperty("--sheen-y", `${(ny * 100).toFixed(1)}%`);
  });

  coverFrame.addEventListener("pointerleave", () => {
    coverFrame.style.setProperty("--tilt-x", "0deg");
    coverFrame.style.setProperty("--tilt-y", "0deg");
    coverFrame.style.setProperty("--sheen-x", "50%");
    coverFrame.style.setProperty("--sheen-y", "50%");
  });
}

function bindSeekSlider(slider) {
  slider.addEventListener("input", () => {
    state.isSeeking = true;
    const ratio = Number(slider.value) / 1000;
    updateProgressIndicators(ratio);
    const dur = audio.duration;
    if (Number.isFinite(dur) && dur > 0) {
      const targetSec = ratio * dur;
      const targetStr = formatTime(targetSec);
      timeElapsedEl.textContent = targetStr;
      fsElapsedEl.textContent = targetStr;
      syncLyricsToTime(targetSec, { forceScroll: true });
    }
    if (waveformController) waveformController.drawOnce();
  });

  slider.addEventListener("change", () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      const targetSec = (Number(slider.value) / 1000) * audio.duration;
      audio.currentTime = targetSec;
      syncLyricsToTime(targetSec, { forceScroll: true });
    }
    state.isSeeking = false;
    if (waveformController) waveformController.drawOnce();
  });
}

function bindEvents() {
  playBtn.addEventListener("click", togglePlayPause);
  fsPlayBtn.addEventListener("click", togglePlayPause);
  miniPlayBtn.addEventListener("click", togglePlayPause);

  prevBtn.addEventListener("click", playPrevious);
  fsPrevBtn.addEventListener("click", playPrevious);
  nextBtn.addEventListener("click", () => playNext({ fromEnd: false }));
  fsNextBtn.addEventListener("click", () => playNext({ fromEnd: false }));
  miniNextBtn.addEventListener("click", () => playNext({ fromEnd: false }));

  shuffleBtn.addEventListener("click", () => {
    state.shuffle = !state.shuffle;
    updateTransportButtons();
    savePersistedState();
  });

  repeatBtn.addEventListener("click", () => {
    const order = ["off", "all", "one"];
    state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length];
    updateTransportButtons();
    savePersistedState();
  });

  muteBtn.addEventListener("click", () => {
    state.muted = !state.muted;
    triggerMuteBounce();
    updateVolumeUI({ pop: true });
    savePersistedState();
  });

  volumeSlider.addEventListener("input", () => {
    state.volume = Number(volumeSlider.value);
    if (state.volume > 0 && state.muted) state.muted = false;
    updateVolumeUI({ pop: true });
    savePersistedState();
  });

  bindSeekSlider(seekSlider);
  bindSeekSlider(fsSeekSlider);

  scrubberWrap.addEventListener("pointermove", (e) => {
    const rect = scrubberWrap.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    state.hoverRatio = ratio;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    if (dur > 0) {
      seekTooltip.hidden = false;
      seekTooltip.style.left = `${(ratio * 100).toFixed(2)}%`;
      seekTooltip.textContent = formatTime(ratio * dur);
    }
    if (waveformController) waveformController.drawOnce();
  });

  scrubberWrap.addEventListener("pointerleave", () => {
    state.hoverRatio = null;
    seekTooltip.hidden = true;
    if (waveformController) waveformController.drawOnce();
  });

  viewTracksBtn.addEventListener("click", () => setRightView("tracks"));
  viewLyricsBtn.addEventListener("click", () => setRightView("lyrics", { pop: true }));

  const pauseAutoScroll = () => {
    state.manualScrollUntil = performance.now() + 4000;
  };
  lyricsPanel.addEventListener("wheel", pauseAutoScroll, { passive: true });
  lyricsPanel.addEventListener("touchstart", pauseAutoScroll, { passive: true });

  audio.addEventListener("loadedmetadata", () => {
    const track = TRACKS[state.trackIndex];
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      state.measuredDurations.set(track.id, audio.duration);
      updateTrackDurationReadout(track);
      const rowDur = tracklistRoot.querySelector(`[data-duration-for="${track.id}"]`);
      if (rowDur) rowDur.textContent = formatTime(audio.duration);
    }
  });

  audio.addEventListener("timeupdate", () => {
    if (state.isSeeking) return;
    const dur = audio.duration;
    const cur = audio.currentTime;
    const curStr = formatTime(cur);
    timeElapsedEl.textContent = curStr;
    fsElapsedEl.textContent = curStr;

    const track = TRACKS[state.trackIndex];
    const measured = state.measuredDurations.get(track.id);
    const durLabel = Number.isFinite(measured) ? formatTime(measured) : track.duration;
    miniTimeEl.textContent = `${curStr} / ${durLabel}`;

    if (Number.isFinite(dur) && dur > 0) {
      updateProgressIndicators(cur / dur);
    }
    syncLyricsToTime(cur);
  });

  audio.addEventListener("play", updateTransportButtons);
  audio.addEventListener("pause", updateTransportButtons);
  audio.addEventListener("ended", () => playNext({ fromEnd: true }));
  audio.addEventListener("error", () => {
    setStatusError(`Could not load "${TRACKS[state.trackIndex].file}".`);
    updateTransportButtons();
  });

  discTabButtons.forEach((btn) => {
    btn.addEventListener("click", () => setFilter(btn.dataset.filter));
  });

  fullscreenBtn.addEventListener("click", toggleFullscreen);
  fsExitBtn.addEventListener("click", () => exitFullscreen());
  fsLyricsBtn.addEventListener("click", toggleFullscreenLyrics);
  fsModeButtons.forEach((btn) => {
    btn.addEventListener("click", () => setVisualMode(btn.dataset.visual));
  });

  fullscreenStage.addEventListener("pointermove", scheduleFsHudHide);
  fullscreenStage.addEventListener("pointerdown", scheduleFsHudHide);

  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && state.fullscreen) {
      exitFullscreen({ fromNativeEvent: true });
    }
    if (visualEngine && state.fullscreen) visualEngine.resize();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (backdropEngine) backdropEngine.pause();
      if (visualEngine) visualEngine.stop();
      if (waveformController) waveformController.syncLoop();
    } else {
      if (state.fullscreen) {
        if (visualEngine) visualEngine.start();
      } else {
        if (backdropEngine) backdropEngine.resume();
        if (waveformController) {
          waveformController.drawOnce();
          waveformController.syncLoop();
        }
      }
    }
  });

  shortcutsBtn.addEventListener("click", () => {
    if (typeof shortcutsDialog.showModal === "function") {
      shortcutsDialog.showModal();
    }
  });

  shortcutsClose.addEventListener("click", () => shortcutsDialog.close());
  shortcutsDialog.addEventListener("click", (e) => {
    if (e.target === shortcutsDialog) shortcutsDialog.close();
  });

  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" && document.activeElement.type !== "range") return;

    if (state.fullscreen) scheduleFsHudHide();

    if (e.key === "Escape") {
      if (shortcutsDialog.open) {
        shortcutsDialog.close();
        return;
      }
      if (state.fullscreen) {
        exitFullscreen();
      }
      return;
    }

    if (e.key === "?" || (e.shiftKey && e.key === "/")) {
      e.preventDefault();
      if (shortcutsDialog.open) shortcutsDialog.close();
      else shortcutsDialog.showModal();
      return;
    }

    if (shortcutsDialog.open) return;

    switch (e.key) {
      case " ":
        if (tag === "BUTTON") return;
        e.preventDefault();
        togglePlayPause();
        break;
      case "ArrowRight":
        if (tag === "INPUT") return;
        e.preventDefault();
        if (Number.isFinite(audio.duration)) {
          audio.currentTime = Math.min(audio.duration, audio.currentTime + (e.shiftKey ? 15 : 5));
          syncLyricsToTime(audio.currentTime, { forceScroll: true });
        }
        break;
      case "ArrowLeft":
        if (tag === "INPUT") return;
        e.preventDefault();
        audio.currentTime = Math.max(0, audio.currentTime - (e.shiftKey ? 15 : 5));
        syncLyricsToTime(audio.currentTime, { forceScroll: true });
        break;
      case "ArrowUp":
        if (tag === "INPUT") return;
        e.preventDefault();
        state.volume = Math.min(1, Math.round((state.volume + 0.05) * 100) / 100);
        state.muted = false;
        updateVolumeUI({ pop: true });
        savePersistedState();
        break;
      case "ArrowDown":
        if (tag === "INPUT") return;
        e.preventDefault();
        state.volume = Math.max(0, Math.round((state.volume - 0.05) * 100) / 100);
        updateVolumeUI({ pop: true });
        savePersistedState();
        break;
      case "n":
      case "N":
        e.preventDefault();
        playNext({ fromEnd: false });
        break;
      case "p":
      case "P":
        e.preventDefault();
        playPrevious();
        break;
      case "m":
      case "M":
        e.preventDefault();
        state.muted = !state.muted;
        triggerMuteBounce();
        updateVolumeUI({ pop: true });
        savePersistedState();
        break;
      case "s":
      case "S":
        e.preventDefault();
        state.shuffle = !state.shuffle;
        updateTransportButtons();
        savePersistedState();
        break;
      case "r":
      case "R": {
        e.preventDefault();
        const order = ["off", "all", "one"];
        state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length];
        updateTransportButtons();
        savePersistedState();
        break;
      }
      case "l":
      case "L":
        e.preventDefault();
        if (state.fullscreen) {
          toggleFullscreenLyrics();
        } else {
          setRightView(state.rightView === "tracks" ? "lyrics" : "tracks", { pop: true });
        }
        break;
      case "f":
      case "F":
        e.preventDefault();
        toggleFullscreen();
        break;
      case "v":
      case "V":
        if (state.fullscreen) {
          e.preventDefault();
          cycleVisualMode();
        }
        break;
      default:
        break;
    }
  });

  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.setActionHandler("play", () => playCurrent({ autoOpenLyrics: true }));
      navigator.mediaSession.setActionHandler("pause", () => {
        audio.pause();
        updateTransportButtons();
      });
      navigator.mediaSession.setActionHandler("previoustrack", () => playPrevious());
      navigator.mediaSession.setActionHandler("nexttrack", () => playNext({ fromEnd: false }));
      navigator.mediaSession.setActionHandler("seekto", (details) => {
        if (typeof details.seekTime === "number" && Number.isFinite(audio.duration)) {
          audio.currentTime = details.seekTime;
          syncLyricsToTime(details.seekTime, { forceScroll: true });
        }
      });
    } catch {
      // Ignore unsupported MediaSession handlers.
    }
  }

  if ("IntersectionObserver" in window && transportAnchor) {
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        const showMini = !entry.isIntersecting && window.innerWidth < 960 && !state.fullscreen;
        miniPlayer.hidden = !showMini;
      },
      { threshold: 0.05 }
    );
    observer.observe(transportAnchor);
  }
}

function createWaveformController() {
  const horizonCtx = horizonCanvas.getContext("2d");
  if (!horizonCtx) {
    return { drawOnce() {}, syncLoop() {} };
  }

  const WAVE_INTERVAL = 1000 / 24; // Smooth 24fps while playing; 0fps when paused or fullscreen
  let hWidth = 0;
  let hHeight = 0;
  let rafId = 0;
  let lastDrawTs = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const rect = horizonCanvas.getBoundingClientRect();
    hWidth = Math.max(120, Math.floor(rect.width));
    hHeight = Math.max(28, Math.floor(rect.height));
    horizonCanvas.width = Math.floor(hWidth * dpr);
    horizonCanvas.height = Math.floor(hHeight * dpr);
    horizonCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawOnce() {
    const metrics = getAudioMetrics();
    const playing = metrics.playing;

    if (playing && !state.isSeeking) {
      syncLyricsToTime(audio.currentTime);
    }

    horizonCtx.clearRect(0, 0, hWidth, hHeight);
    const track = TRACKS[state.trackIndex];
    const silhouette = waveformCache.get(track.id) || [];
    const bars = 64;
    const step = hWidth / bars;
    const barW = Math.max(1.5, Math.min(3, step * 0.5));
    const midY = hHeight / 2;

    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const progress = state.isSeeking
      ? Number(seekSlider.value) / 1000
      : dur > 0
      ? Math.min(1, Math.max(0, audio.currentTime / dur))
      : 0;
    const playX = progress * hWidth;

    for (let i = 0; i < bars; i++) {
      const ratio = i / (bars - 1);
      const base = silhouette[i] || 0.35;
      const binVal = playing && metrics.bins ? metrics.bins[i % metrics.bins.length] / 255 : 0;
      const amp = playing ? Math.min(1, base * 0.68 + binVal * 0.52) : base * 0.82;
      const barH = Math.max(3, amp * (hHeight * 0.82));
      const x = i * step + (step - barW) / 2;

      const isPlayed = ratio <= progress;
      const isHoverPreview = state.hoverRatio !== null && ratio <= state.hoverRatio && !isPlayed;

      if (isPlayed) {
        horizonCtx.fillStyle = "#d8b878";
      } else if (isHoverPreview) {
        horizonCtx.fillStyle = "rgba(216, 184, 120, 0.48)";
      } else {
        horizonCtx.fillStyle = "rgba(241, 236, 226, 0.2)";
      }
      horizonCtx.fillRect(x, midY - barH / 2, barW, barH);
    }

    horizonCtx.fillStyle = "#f1ece2";
    horizonCtx.fillRect(Math.max(0, Math.min(hWidth - 1.5, playX - 0.75)), 3, 1.5, hHeight - 6);
  }

  function tick(ts) {
    if (audio.paused || audio.ended || state.fullscreen || document.hidden || prefersReducedMotion) {
      rafId = 0;
      return;
    }
    rafId = requestAnimationFrame(tick);
    if (lastDrawTs && ts - lastDrawTs < WAVE_INTERVAL) return;
    lastDrawTs = ts;
    drawOnce();
  }

  function syncLoop() {
    const shouldRun = !audio.paused && !audio.ended && !state.fullscreen && !document.hidden && !prefersReducedMotion;
    if (shouldRun && !rafId) {
      lastDrawTs = 0;
      rafId = requestAnimationFrame(tick);
    } else if (!shouldRun && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  resize();
  window.addEventListener("resize", () => {
    resize();
    drawOnce();
    if (backdropEngine && !state.fullscreen) backdropEngine.resize();
    if (visualEngine && state.fullscreen) visualEngine.resize();
  });

  drawOnce();
  return { drawOnce, syncLoop };
}

function init() {
  loadPersistedState();
  renderCredits();
  renderTracklist();
  updateVolumeUI();
  updateRightViewUI();
  setupSleeveTilt();
  backdropEngine = createBackdropEngine(hazeCanvas, driftCanvas, getAudioMetrics);
  backdropEngine.start();
  updateAtmosphereLabel();
  visualEngine = createVisualEngine(fsCanvas, coverImage, getAudioMetrics, () => {
    if (!audio.paused && !state.isSeeking) {
      syncLyricsToTime(audio.currentTime);
    }
  });
  waveformController = createWaveformController();
  bindEvents();
  selectTrack(state.trackIndex, { autoplay: false });
}

init();
