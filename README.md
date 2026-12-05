# only-souvlaki

A dedicated, album-themed listening room for Slowdive's *Souvlaki* (Creation Records, CRECD 139, 1993) — featuring all 19 tracks across the original 10-track LP, *Outside Your Room* single cuts, and the *5 EP* + remixes.

## Run Locally

Audio files (`.mp3`) and local offline subtitle lyrics (`.srt`) are excluded from Git (`.gitignore`). Place your local `.mp3` files matching `tracks.js` inside `assets/audio/` (and optional offline `.srt` files inside `assets/lyrics/`), then serve the directory with any static HTTP server:

```bash
npx serve .
```

or with Python:

```bash
python -m http.server 4173
```

Then open `http://localhost:4173` (or the printed port) in your browser.

## Features

- **Single-viewport desktop sleeve** (`100dvh`) pairing the framed album player on the left with a scrollable tracklist / time-synced lyrics panel and Creation Records credits on the right.
- **Live online synced lyrics (`L`)**: fetches accurate *Souvlaki* synced lyrics from [LRCLIB](https://lrclib.net) (with local `.srt` fallback), automatically pops into view when playback begins, supports click-to-seek lines, and auto-centers active lyrics.
- **Cycling atmospheric backdrops**: smoothly alternates between **Snowfall** and **Stargazing** (twinkling stars & shooting stars) after each track in normal view, pausing cleanly when Fullscreen visuals open.
- **Crisp audio-reactive controls**: 64-bar interactive waveform scrubber with hover time preview, circular play progress ring, animated volume speaker & slider, 3D sleeve tilt, and crisp track-switch transitions.
- **Fullscreen Cover Visuals (`F`)**: launched directly next to the volume controls, rendering seamless looping visuals of the *Souvlaki* album cover across three modes (`Tape Drift`, `Prism Echo`, `Film Strip` — switch with `V`) plus live synced lyric captions (`L`).
